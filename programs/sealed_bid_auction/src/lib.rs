use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};
use arcium_anchor::prelude::*;
use arcium_client::idl::arcium::types::CallbackAccount;

const MAX_BIDS: usize = 10;
const COMP_DEF_OFFSET_DETERMINE_WINNER: u32 = comp_def_offset("determine_winner");
const EXECUTION_WINDOW: i64 = 3600; // 1 hour for winner to execute after MPC reveals them

// enc_min_fill starts at byte 147 of IntentAccount (including 8-byte discriminator).
// This offset is hardcoded into the ArgBuilder so it must never move.
const ENC_MIN_FILL_OFFSET: u32 = 147;

// enc_solver_lo, enc_solver_hi, enc_fill_amount are 3 × 32 bytes starting at byte 122 of BidAccount.
const BID_ENC_OFFSET: u32 = 122;
const BID_ENC_SIZE: u32 = 96;

declare_id!("3d1FfbF7hriLQ2znrrbpwntxWgWjZ3KnFCxp6NtxbK19");

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum IntentStatus {
    Open,
    BiddingClosed,
    Determining, // MPC in-flight — blocks duplicate determine_winner calls
    Settled,
    Executed,
    Failed,
}

#[arcium_program]
pub mod sealed_bid_auction {
    use super::*;

    // One-time deploy step: register the determine_winner circuit with Arcium.
    pub fn init_determine_winner_comp_def(ctx: Context<InitDetermineWinnerCompDef>) -> Result<()> {
        init_comp_def(ctx.accounts, None, None)?;
        Ok(())
    }

    // User locks token_in into the vault and posts an encrypted minimum fill amount.
    pub fn create_intent(
        ctx: Context<CreateIntent>,
        amount_in: u64,
        duration: i64,
        user_pubkey: [u8; 32],  // X25519 ephemeral pubkey for min_fill ECDH
        min_fill_nonce: u128,   // Rescue cipher nonce
        enc_min_fill: [u8; 32], // Rescue-encrypted minimum fill amount
    ) -> Result<()> {
        require!(amount_in > 0, ErrorCode::InvalidAmount);
        require!(duration > 0, ErrorCode::InvalidDuration);

        let intent = &mut ctx.accounts.intent;
        intent.bump = ctx.bumps.intent;
        intent.user = ctx.accounts.user.key();
        intent.token_in_mint = ctx.accounts.token_in_mint.key();
        intent.token_out_mint = ctx.accounts.token_out_mint.key();
        intent.amount_in = amount_in;
        let clock = Clock::get()?;
        intent.end_time = clock.unix_timestamp + duration;
        intent.bid_count = 0;
        intent.status = IntentStatus::Open;
        intent.winner = [0u8; 32];
        intent.fill_amount = 0;
        intent.execution_deadline = 0;
        intent.user_pubkey = user_pubkey;
        intent.min_fill_nonce = min_fill_nonce;
        intent.enc_min_fill = enc_min_fill;
        intent.vault_bump = ctx.bumps.vault;

        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.user_token_in.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            amount_in,
        )?;

        emit!(IntentCreatedEvent {
            intent: intent.key(),
            user: intent.user,
            amount_in,
            token_in_mint: ctx.accounts.token_in_mint.key(),
            token_out_mint: ctx.accounts.token_out_mint.key(),
            end_time: intent.end_time,
        });

        Ok(())
    }

    // Solver stores an encrypted bid (fill_amount + identity) in a PDA. No MPC yet.
    pub fn submit_bid(
        ctx: Context<SubmitBid>,
        encrypted_solver_lo: [u8; 32],
        encrypted_solver_hi: [u8; 32],
        encrypted_fill_amount: [u8; 32],
        solver_pubkey: [u8; 32], // X25519 ephemeral pubkey for ECDH
        nonce: u128,
    ) -> Result<()> {
        let intent = &ctx.accounts.intent;
        require!(intent.status == IntentStatus::Open, ErrorCode::IntentNotOpen);
        require!(
            Clock::get()?.unix_timestamp < intent.end_time,
            ErrorCode::BiddingWindowClosed
        );
        require!(
            (intent.bid_count as usize) < MAX_BIDS,
            ErrorCode::MaxBidsReached
        );

        let bid_index = intent.bid_count;
        let bid = &mut ctx.accounts.bid;
        bid.bump = ctx.bumps.bid;
        bid.intent = ctx.accounts.intent.key();
        bid.solver = ctx.accounts.solver.key();
        bid.bid_index = bid_index;
        bid.solver_pubkey = solver_pubkey;
        bid.nonce = nonce;
        bid.enc_solver_lo = encrypted_solver_lo;
        bid.enc_solver_hi = encrypted_solver_hi;
        bid.enc_fill_amount = encrypted_fill_amount;

        let intent = &mut ctx.accounts.intent;
        intent.bid_count = bid_index
            .checked_add(1)
            .ok_or(ErrorCode::BidCountOverflow)?;

        emit!(BidSubmittedEvent {
            intent: intent.key(),
            bid_count: intent.bid_count,
        });

        Ok(())
    }

    // Anyone can close bidding once end_time has passed. Emits event solvers listen to.
    pub fn close_bidding(ctx: Context<CloseBidding>) -> Result<()> {
        let intent = &mut ctx.accounts.intent;
        require!(intent.status == IntentStatus::Open, ErrorCode::IntentNotOpen);
        require!(
            Clock::get()?.unix_timestamp >= intent.end_time,
            ErrorCode::BiddingWindowNotClosed
        );
        intent.status = IntentStatus::BiddingClosed;

        emit!(BiddingClosedEvent {
            intent: intent.key(),
            bid_count: intent.bid_count,
        });

        Ok(())
    }

    // Anyone can trigger MPC settlement. Solvers race to call this (winner gets token_in).
    // Bid PDAs must be passed in index order as remaining_accounts.
    pub fn determine_winner(
        ctx: Context<DetermineWinner>,
        computation_offset: u64,
    ) -> Result<()> {
        let intent_key = ctx.accounts.intent.key();
        let user_pubkey = ctx.accounts.intent.user_pubkey;
        let min_fill_nonce = ctx.accounts.intent.min_fill_nonce;
        let bid_count = ctx.accounts.intent.bid_count as usize;
        let status = ctx.accounts.intent.status;

        require!(status == IntentStatus::BiddingClosed, ErrorCode::BiddingNotClosed);
        require!(
            ctx.remaining_accounts.len() == bid_count,
            ErrorCode::WrongBidCount
        );

        // No bids: skip MPC and fail immediately.
        if bid_count == 0 {
            ctx.accounts.intent.status = IntentStatus::Failed;
            emit!(WinnerRevealedEvent {
                intent: intent_key,
                winner: [0u8; 32],
                fill_amount: 0,
            });
            return Ok(());
        }

        // Lock immediately — any second call will see Determining and be rejected.
        ctx.accounts.intent.status = IntentStatus::Determining;

        let mut bids: Vec<(Pubkey, [u8; 32], u128)> = Vec::with_capacity(bid_count);
        for (i, acc_info) in ctx.remaining_accounts.iter().enumerate() {
            let bid = {
                let data = acc_info.try_borrow_data()?;
                BidAccount::try_deserialize(&mut &data[..])?
            };
            require!(bid.intent == intent_key, ErrorCode::InvalidBidAccount);
            require!(bid.bid_index == i as u8, ErrorCode::InvalidBidAccount);
            bids.push((*acc_info.key, bid.solver_pubkey, bid.nonce));
        }

        let mut args_builder = ArgBuilder::new()
            .x25519_pubkey(user_pubkey)
            .plaintext_u128(min_fill_nonce)
            .account(intent_key, ENC_MIN_FILL_OFFSET, 32);

        for i in 0..MAX_BIDS {
            let idx = if i < bid_count { i } else { 0 }; // pad empty slots with bids[0]
            let (bid_key, solver_pubkey, nonce) = bids[idx];
            args_builder = args_builder
                .x25519_pubkey(solver_pubkey)
                .plaintext_u128(nonce)
                .account(bid_key, BID_ENC_OFFSET, BID_ENC_SIZE);
        }

        let args = args_builder.build();
        ctx.accounts.sign_pda_account.bump = ctx.bumps.sign_pda_account;

        queue_computation(
            ctx.accounts,
            computation_offset,
            args,
            vec![DetermineWinnerCallback::callback_ix(
                computation_offset,
                &ctx.accounts.mxe_account,
                &[CallbackAccount {
                    pubkey: intent_key,
                    is_writable: true,
                }],
            )?],
            1,
            0,
        )?;

        Ok(())
    }

    // Called by Arcium after MPC finishes. Writes winner and fill_amount to intent.
    #[arcium_callback(encrypted_ix = "determine_winner")]
    pub fn determine_winner_callback(
        ctx: Context<DetermineWinnerCallback>,
        output: SignedComputationOutputs<DetermineWinnerOutput>,
    ) -> Result<()> {
        let (winner_lo, winner_hi, fill_amount) = match output.verify_output(
            &ctx.accounts.cluster_account,
            &ctx.accounts.computation_account,
        ) {
            Ok(DetermineWinnerOutput {
                field_0:
                    DetermineWinnerOutputStruct0 {
                        field_0:
                            DetermineWinnerOutputStruct00 {
                                field_0: winner_lo,
                                field_1: winner_hi,
                            },
                        field_1: fill_amount,
                    },
            }) => (winner_lo, winner_hi, fill_amount),
            Err(_) => return Err(ErrorCode::AbortedComputation.into()),
        };

        let mut winner = [0u8; 32];
        winner[..16].copy_from_slice(&winner_lo.to_le_bytes());
        winner[16..].copy_from_slice(&winner_hi.to_le_bytes());

        let intent_key = ctx.accounts.intent.key();
        let intent = &mut ctx.accounts.intent;

        if fill_amount == 0 {
            // No bid met the user's min_fill — MPC returns zero winner.
            intent.status = IntentStatus::Failed;
        } else {
            intent.winner = winner;
            intent.fill_amount = fill_amount;
            intent.execution_deadline = Clock::get()?.unix_timestamp + EXECUTION_WINDOW;
            intent.status = IntentStatus::Settled;
        }

        emit!(WinnerRevealedEvent {
            intent: intent_key,
            winner,
            fill_amount,
        });

        Ok(())
    }

    // Winning solver sends fill_amount token_out to user and receives amount_in token_in from vault.
    pub fn execute_swap(ctx: Context<ExecuteSwap>) -> Result<()> {
        let intent = &ctx.accounts.intent;

        // Guard: winner must be a real pubkey, not zero-bytes (defense in depth).
        require!(intent.winner != [0u8; 32], ErrorCode::Unauthorized);
        require!(
            Clock::get()?.unix_timestamp <= intent.execution_deadline,
            ErrorCode::ExecutionDeadlinePassed
        );

        let fill_amount = intent.fill_amount;
        let amount_in = intent.amount_in;
        let user_key = intent.user;
        let bump = intent.bump;

        // Solver pays fill_amount token_out → user.
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.winner_token_out.to_account_info(),
                    to: ctx.accounts.user_token_out.to_account_info(),
                    authority: ctx.accounts.winner.to_account_info(),
                },
            ),
            fill_amount,
        )?;

        // Vault releases amount_in token_in → solver. Intent PDA signs via stored bump.
        let seeds: &[&[u8]] = &[b"intent", user_key.as_ref(), &[bump]];
        let signer = &[seeds];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.vault.to_account_info(),
                    to: ctx.accounts.winner_token_in.to_account_info(),
                    authority: ctx.accounts.intent.to_account_info(),
                },
                signer,
            ),
            amount_in,
        )?;

        ctx.accounts.intent.status = IntentStatus::Executed;

        emit!(SwapExecutedEvent {
            intent: ctx.accounts.intent.key(),
            winner: ctx.accounts.winner.key(),
            amount_in,
            fill_amount,
        });

        Ok(())
    }

    // Anyone can trigger refund: no winner (Failed) or winner missed the deadline (Settled+expired).
    pub fn refund_user(ctx: Context<RefundUser>) -> Result<()> {
        let intent = &ctx.accounts.intent;
        let now = Clock::get()?.unix_timestamp;
        let can_refund = intent.status == IntentStatus::Failed
            || (intent.status == IntentStatus::Settled && now > intent.execution_deadline);
        require!(can_refund, ErrorCode::NotRefundable);

        // Explicit guard: prevents a second call from trying to transfer from an empty vault.
        require!(ctx.accounts.vault.amount > 0, ErrorCode::VaultAlreadyDrained);

        let amount_in = intent.amount_in;
        let user_key = intent.user;
        let bump = intent.bump;

        let seeds: &[&[u8]] = &[b"intent", user_key.as_ref(), &[bump]];
        let signer = &[seeds];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.vault.to_account_info(),
                    to: ctx.accounts.user_token_in.to_account_info(),
                    authority: ctx.accounts.intent.to_account_info(),
                },
                signer,
            ),
            amount_in,
        )?;

        ctx.accounts.intent.status = IntentStatus::Failed;

        emit!(UserRefundedEvent {
            intent: ctx.accounts.intent.key(),
            user: ctx.accounts.user.key(),
            amount_in,
        });

        Ok(())
    }
}

// ── Account structs ───────────────────────────────────────────────────────────

#[account]
#[derive(InitSpace)]
pub struct IntentAccount {
    pub bump: u8,
    pub user: Pubkey,         // wallet address — owner, token recipient, PDA seed
    pub amount_in: u64,
    pub end_time: i64,
    pub bid_count: u8,
    pub status: IntentStatus,
    pub winner: [u8; 32],
    pub fill_amount: u64,
    pub user_pubkey: [u8; 32],  // X25519 ephemeral key used to encrypt min_fill
    pub min_fill_nonce: u128,
    pub enc_min_fill: [u8; 32], // ← must stay at byte offset 147 (ENC_MIN_FILL_OFFSET)
    pub token_in_mint: Pubkey,
    pub token_out_mint: Pubkey,
    pub execution_deadline: i64,
    pub vault_bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct BidAccount {
    pub bump: u8,
    pub intent: Pubkey,
    pub solver: Pubkey,
    pub bid_index: u8,
    pub solver_pubkey: [u8; 32], // X25519 ephemeral key used to encrypt the bid
    pub nonce: u128,
    pub enc_solver_lo: [u8; 32], // ← starts at BID_ENC_OFFSET (byte 122)
    pub enc_solver_hi: [u8; 32],
    pub enc_fill_amount: [u8; 32],
}

// ── Instruction account contexts ──────────────────────────────────────────────

#[derive(Accounts)]
pub struct CreateIntent<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    pub token_in_mint: Account<'info, Mint>,
    pub token_out_mint: Account<'info, Mint>,
    #[account(
        init,
        payer = user,
        space = 8 + IntentAccount::INIT_SPACE,
        seeds = [b"intent", user.key().as_ref()],
        bump,
    )]
    pub intent: Account<'info, IntentAccount>,
    #[account(
        init,
        payer = user,
        token::mint = token_in_mint,
        token::authority = intent,
        seeds = [b"vault", intent.key().as_ref()],
        bump,
    )]
    pub vault: Account<'info, TokenAccount>,
    #[account(
        mut,
        associated_token::mint = token_in_mint,
        associated_token::authority = user,
    )]
    pub user_token_in: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SubmitBid<'info> {
    #[account(mut)]
    pub solver: Signer<'info>,
    #[account(mut)]
    pub intent: Account<'info, IntentAccount>,
    #[account(
        init,
        payer = solver,
        space = 8 + BidAccount::INIT_SPACE,
        seeds = [b"bid", intent.key().as_ref(), &[intent.bid_count]],
        bump,
    )]
    pub bid: Account<'info, BidAccount>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CloseBidding<'info> {
    #[account(mut)]
    pub intent: Account<'info, IntentAccount>,
}

#[queue_computation_accounts("determine_winner", caller)]
#[derive(Accounts)]
#[instruction(computation_offset: u64)]
pub struct DetermineWinner<'info> {
    #[account(mut)]
    pub caller: Signer<'info>, // anyone — solver, keeper, or user; pays Arcium fee
    #[account(mut)]
    pub intent: Box<Account<'info, IntentAccount>>,
    #[account(
        init_if_needed,
        space = 9,
        payer = caller,
        seeds = [&SIGN_PDA_SEED],
        bump,
        address = derive_sign_pda!(),
    )]
    pub sign_pda_account: Account<'info, ArciumSignerAccount>,
    #[account(address = derive_mxe_pda!())]
    pub mxe_account: Account<'info, MXEAccount>,
    #[account(mut, address = derive_mempool_pda!(mxe_account, ErrorCode::ClusterNotSet))]
    /// CHECK: checked by arcium program.
    pub mempool_account: UncheckedAccount<'info>,
    #[account(mut, address = derive_execpool_pda!(mxe_account, ErrorCode::ClusterNotSet))]
    /// CHECK: checked by arcium program.
    pub executing_pool: UncheckedAccount<'info>,
    #[account(mut, address = derive_comp_pda!(computation_offset, mxe_account, ErrorCode::ClusterNotSet))]
    /// CHECK: checked by arcium program.
    pub computation_account: UncheckedAccount<'info>,
    #[account(address = derive_comp_def_pda!(COMP_DEF_OFFSET_DETERMINE_WINNER))]
    pub comp_def_account: Account<'info, ComputationDefinitionAccount>,
    #[account(mut, address = derive_cluster_pda!(mxe_account, ErrorCode::ClusterNotSet))]
    pub cluster_account: Account<'info, Cluster>,
    #[account(mut, address = ARCIUM_FEE_POOL_ACCOUNT_ADDRESS)]
    pub pool_account: Account<'info, FeePool>,
    #[account(mut, address = ARCIUM_CLOCK_ACCOUNT_ADDRESS)]
    pub clock_account: Account<'info, ClockAccount>,
    pub system_program: Program<'info, System>,
    pub arcium_program: Program<'info, Arcium>,
}

#[callback_accounts("determine_winner")]
#[derive(Accounts)]
pub struct DetermineWinnerCallback<'info> {
    pub arcium_program: Program<'info, Arcium>,
    #[account(address = derive_comp_def_pda!(COMP_DEF_OFFSET_DETERMINE_WINNER))]
    pub comp_def_account: Account<'info, ComputationDefinitionAccount>,
    #[account(address = derive_mxe_pda!())]
    pub mxe_account: Account<'info, MXEAccount>,
    /// CHECK: checked by arcium program.
    pub computation_account: UncheckedAccount<'info>,
    #[account(address = derive_cluster_pda!(mxe_account, ErrorCode::ClusterNotSet))]
    pub cluster_account: Account<'info, Cluster>,
    #[account(address = ::anchor_lang::solana_program::sysvar::instructions::ID)]
    /// CHECK: verified by address constraint.
    pub instructions_sysvar: AccountInfo<'info>,
    #[account(mut)]
    pub intent: Account<'info, IntentAccount>,
}

#[derive(Accounts)]
pub struct ExecuteSwap<'info> {
    #[account(mut)]
    pub winner: Signer<'info>,
    #[account(
        mut,
        has_one = user @ ErrorCode::Unauthorized,
        constraint = winner.key().to_bytes() == intent.winner @ ErrorCode::Unauthorized,
        constraint = intent.status == IntentStatus::Settled @ ErrorCode::NotSettled,
    )]
    pub intent: Account<'info, IntentAccount>,
    /// CHECK: validated via has_one on intent.
    pub user: UncheckedAccount<'info>,
    #[account(constraint = token_in_mint.key() == intent.token_in_mint @ ErrorCode::Unauthorized)]
    pub token_in_mint: Account<'info, Mint>,
    #[account(constraint = token_out_mint.key() == intent.token_out_mint @ ErrorCode::Unauthorized)]
    pub token_out_mint: Account<'info, Mint>,
    #[account(
        mut,
        seeds = [b"vault", intent.key().as_ref()],
        bump = intent.vault_bump,
        token::mint = token_in_mint,
        token::authority = intent,
    )]
    pub vault: Account<'info, TokenAccount>,
    #[account(
        mut,
        associated_token::mint = token_in_mint,
        associated_token::authority = winner,
    )]
    pub winner_token_in: Account<'info, TokenAccount>,
    #[account(
        mut,
        associated_token::mint = token_out_mint,
        associated_token::authority = winner,
    )]
    pub winner_token_out: Account<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = winner,
        associated_token::mint = token_out_mint,
        associated_token::authority = user,
    )]
    pub user_token_out: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RefundUser<'info> {
    #[account(mut)]
    pub caller: Signer<'info>, // anyone — keeper pays, tokens always return to intent.user
    /// CHECK: validated via has_one on intent.
    pub user: UncheckedAccount<'info>,
    #[account(mut, has_one = user @ ErrorCode::Unauthorized)]
    pub intent: Account<'info, IntentAccount>,
    #[account(constraint = token_in_mint.key() == intent.token_in_mint @ ErrorCode::Unauthorized)]
    pub token_in_mint: Account<'info, Mint>,
    #[account(
        mut,
        seeds = [b"vault", intent.key().as_ref()],
        bump = intent.vault_bump,
        token::mint = token_in_mint,
        token::authority = intent,
    )]
    pub vault: Account<'info, TokenAccount>,
    #[account(
        mut,
        associated_token::mint = token_in_mint,
        associated_token::authority = user,
    )]
    pub user_token_in: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
}

#[init_computation_definition_accounts("determine_winner", payer)]
#[derive(Accounts)]
pub struct InitDetermineWinnerCompDef<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, address = derive_mxe_pda!())]
    pub mxe_account: Box<Account<'info, MXEAccount>>,
    #[account(mut)]
    /// CHECK: checked by arcium program.
    pub comp_def_account: UncheckedAccount<'info>,
    #[account(mut, address = derive_mxe_lut_pda!(mxe_account.lut_offset_slot))]
    /// CHECK: checked by arcium program.
    pub address_lookup_table: UncheckedAccount<'info>,
    #[account(address = LUT_PROGRAM_ID)]
    /// CHECK: Address Lookup Table program.
    pub lut_program: UncheckedAccount<'info>,
    pub arcium_program: Program<'info, Arcium>,
    pub system_program: Program<'info, System>,
}

// ── Events ────────────────────────────────────────────────────────────────────

#[event]
pub struct IntentCreatedEvent {
    pub intent: Pubkey,
    pub user: Pubkey,
    pub amount_in: u64,
    pub token_in_mint: Pubkey,
    pub token_out_mint: Pubkey,
    pub end_time: i64,
}

#[event]
pub struct BidSubmittedEvent {
    pub intent: Pubkey,
    pub bid_count: u8,
}

#[event]
pub struct BiddingClosedEvent {
    pub intent: Pubkey,
    pub bid_count: u8,
}

#[event]
pub struct WinnerRevealedEvent {
    pub intent: Pubkey,
    pub winner: [u8; 32],
    pub fill_amount: u64,
}

#[event]
pub struct SwapExecutedEvent {
    pub intent: Pubkey,
    pub winner: Pubkey,
    pub amount_in: u64,
    pub fill_amount: u64,
}

#[event]
pub struct UserRefundedEvent {
    pub intent: Pubkey,
    pub user: Pubkey,
    pub amount_in: u64,
}

// ── Errors ────────────────────────────────────────────────────────────────────

#[error_code]
pub enum ErrorCode {
    #[msg("The computation was aborted")]
    AbortedComputation,
    #[msg("Cluster not set")]
    ClusterNotSet,
    #[msg("Intent is not open for bidding")]
    IntentNotOpen,
    #[msg("Bidding window has closed")]
    BiddingWindowClosed,
    #[msg("Bidding window has not closed yet")]
    BiddingWindowNotClosed,
    #[msg("Bidding is not closed yet")]
    BiddingNotClosed,
    #[msg("Unauthorized")]
    Unauthorized,
    #[msg("Bid count overflow")]
    BidCountOverflow,
    #[msg("Maximum number of bids reached")]
    MaxBidsReached,
    #[msg("Invalid bid account for this intent")]
    InvalidBidAccount,
    #[msg("Wrong number of bid accounts passed")]
    WrongBidCount,
    #[msg("amount_in must be greater than zero")]
    InvalidAmount,
    #[msg("duration must be greater than zero")]
    InvalidDuration,
    #[msg("Intent is not in Settled status")]
    NotSettled,
    #[msg("Execution deadline has passed")]
    ExecutionDeadlinePassed,
    #[msg("Intent is not eligible for refund")]
    NotRefundable,
    #[msg("Vault has already been drained")]
    VaultAlreadyDrained,
}
