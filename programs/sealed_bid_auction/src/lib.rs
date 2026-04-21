use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};
use arcium_anchor::prelude::*;
use arcium_client::idl::arcium::types::CallbackAccount;

/// Maximum number of bids the circuit can process in one MPC call.
/// Empty slots are padded by repeating bid[0].
const MAX_BIDS: usize = 10;

/// Only one computation definition — for the single batch MPC at settlement.
const COMP_DEF_OFFSET_DETERMINE_WINNER: u32 = comp_def_offset("determine_winner");

/// After the winner is revealed, they have this many seconds to execute the swap
/// before the user can reclaim their deposited tokens.
const EXECUTION_WINDOW: i64 = 120; 

// ── IntentAccount byte layout (including 8-byte Anchor discriminator) ────────
// [0..8]     discriminator
// [8]        bump: u8
// [9..41]    user: Pubkey
// [41..49]   amount_in: u64
// [49..57]   end_time: i64
// [57]       bid_count: u8
// [58]       status: IntentStatus
// [59..91]   winner: [u8; 32]
// [91..99]   fill_amount: u64
// [99..131]  user_pubkey: [u8; 32]   (X25519 ephemeral key for min_fill ECDH)
// [131..147] min_fill_nonce: u128
// [147..179] enc_min_fill: [u8; 32]  ← ENC_MIN_FILL_OFFSET (must not move)
// [179..211] token_in_mint: Pubkey
// [211..243] token_out_mint: Pubkey
// [243..251] execution_deadline: i64
// [251]      vault_bump: u8
const ENC_MIN_FILL_OFFSET: u32 = 147;

// ── BidAccount byte layout ────────────────────────────────────────────────────
// [0..8]     discriminator
// [8]        bump: u8
// [9..41]    intent: Pubkey
// [41..73]   solver: Pubkey
// [73]       bid_index: u8
// [74..106]  solver_pubkey: [u8; 32]  (X25519 ephemeral key for ECDH)
// [106..122] nonce: u128
// [122..154] enc_solver_lo: [u8; 32]
// [154..186] enc_solver_hi: [u8; 32]
// [186..218] enc_fill_amount: [u8; 32]
const BID_ENC_OFFSET: u32 = 122;
const BID_ENC_SIZE: u32 = 96; // 3 × 32 bytes

declare_id!("4AMDarV7NTzJBgwTHmocFiKe9DrVHQKCSEcaKpztwGTd");

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum IntentStatus {
    Open,
    BiddingClosed,
    /// MPC computation is in-flight. Prevents double-determination.
    Determining,
    Settled,
    /// Swap executed — winner deposited token_out, received token_in.
    Executed,
    /// All bids were below the user's hidden min_fill, or winner never executed.
    Failed,
}

#[arcium_program]
pub mod sealed_bid_auction {
    use super::*;

    /// One-time setup: register the determine_winner circuit with Arcium.
    pub fn init_determine_winner_comp_def(ctx: Context<InitDetermineWinnerCompDef>) -> Result<()> {
        init_comp_def(ctx.accounts, None, None)?;
        Ok(())
    }

    // ── create_intent ─────────────────────────────────────────────────────────

    /// User opens a swap intent. Deposits amount_in of token_in into the vault.
    /// The user's minimum acceptable fill amount is kept private: encrypted
    /// client-side with the MXE's X25519 public key and passed as ciphertext.
    pub fn create_intent(
        ctx: Context<CreateIntent>,
        amount_in: u64,
        duration: i64,
        user_pubkey: [u8; 32],  // X25519 ephemeral pubkey used for ECDH
        min_fill_nonce: u128,   // Rescue cipher nonce
        enc_min_fill: [u8; 32], // encrypted min_fill_amount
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

        let intent_key = intent.key();
        let user = intent.user;
        let end_time = intent.end_time;

        emit!(IntentCreatedEvent {
            intent: intent_key,
            user,
            amount_in,
            token_in_mint: ctx.accounts.token_in_mint.key(),
            token_out_mint: ctx.accounts.token_out_mint.key(),
            end_time,
        });

        Ok(())
    }

    // ── submit_bid ────────────────────────────────────────────────────────────

    /// Solver stores an encrypted bid in a dedicated PDA. No MPC — bids are
    /// collected cheaply on-chain; a single MPC call at settlement reads them.
    pub fn submit_bid(
        ctx: Context<SubmitBid>,
        encrypted_solver_lo: [u8; 32],
        encrypted_solver_hi: [u8; 32],
        encrypted_fill_amount: [u8; 32],
        solver_pubkey: [u8; 32], // X25519 ephemeral pubkey used for ECDH
        nonce: u128,             // Rescue cipher nonce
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

        let intent_key = intent.key();
        emit!(BidSubmittedEvent {
            intent: intent_key,
            bid_count: intent.bid_count,
        });

        Ok(())
    }

    // ── close_bidding ─────────────────────────────────────────────────────────

    /// Anyone may close the bidding window once end_time has passed.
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

    // ── determine_winner ──────────────────────────────────────────────────────

    /// Trigger a single MPC computation that reads all encrypted bids plus the
    /// encrypted min_fill and reveals the winner (or zeros if no bid met the
    /// floor). BidAccount PDAs must be passed in order as remaining_accounts.
    ///
    /// Status is set to Determining immediately to prevent duplicate calls
    /// while the MPC is in-flight.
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

        // Short-circuit: no bids → directly Failed, no MPC needed.
        if bid_count == 0 {
            ctx.accounts.intent.status = IntentStatus::Failed;
            emit!(WinnerRevealedEvent {
                intent: intent_key,
                winner: [0u8; 32],
                fill_amount: 0,
            });
            return Ok(());
        }

        // Lock status immediately — prevents a second call while MPC is running.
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
            let idx = if i < bid_count { i } else { 0 };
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

    // ── execute_swap ──────────────────────────────────────────────────────────

    /// The winning solver calls this after MPC reveals them as winner.
    /// They deposit fill_amount of token_out and receive amount_in of token_in.
    /// Must be called within EXECUTION_WINDOW seconds of the callback.
    pub fn execute_swap(ctx: Context<ExecuteSwap>) -> Result<()> {
        let intent = &ctx.accounts.intent;
        require!(intent.status == IntentStatus::Settled, ErrorCode::NotSettled);
        require!(
            ctx.accounts.winner.key().to_bytes() == intent.winner,
            ErrorCode::Unauthorized
        );
        require!(
            Clock::get()?.unix_timestamp <= intent.execution_deadline,
            ErrorCode::ExecutionDeadlinePassed
        );

        let fill_amount = intent.fill_amount;
        let amount_in = intent.amount_in;
        let user_key = intent.user;
        let bump = intent.bump;

        // Winner sends fill_amount token_out → user receives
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

        // Vault releases amount_in token_in → winner receives
        // Intent PDA is the vault authority; sign with its seeds.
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

    // ── refund_user ───────────────────────────────────────────────────────────

    /// User reclaims their deposited token_in when either:
    /// - No bid met the min_fill (status == Failed), OR
    /// - The winner never executed the swap within EXECUTION_WINDOW
    pub fn refund_user(ctx: Context<RefundUser>) -> Result<()> {
        let intent = &ctx.accounts.intent;
        let now = Clock::get()?.unix_timestamp;
        let can_refund = intent.status == IntentStatus::Failed
            || (intent.status == IntentStatus::Settled && now > intent.execution_deadline);
        require!(can_refund, ErrorCode::NotRefundable);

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

// ─── Account structs ──────────────────────────────────────────────────────────

#[account]
#[derive(InitSpace)]
pub struct IntentAccount {
    pub bump: u8,
    pub user: Pubkey,
    pub amount_in: u64,
    pub end_time: i64,
    pub bid_count: u8,
    pub status: IntentStatus,
    pub winner: [u8; 32],
    pub fill_amount: u64,
    /// X25519 ephemeral pubkey the user used for min_fill ECDH
    pub user_pubkey: [u8; 32],
    pub min_fill_nonce: u128,
    pub enc_min_fill: [u8; 32],
    // Fields below are appended after enc_min_fill to preserve ENC_MIN_FILL_OFFSET = 147
    pub token_in_mint: Pubkey,
    pub token_out_mint: Pubkey,
    /// Unix timestamp after which the user can reclaim if winner didn't execute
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
    /// X25519 ephemeral pubkey the solver used for ECDH
    pub solver_pubkey: [u8; 32],
    pub nonce: u128,
    /// Encrypted (lo, hi) of solver's Solana pubkey + encrypted fill_amount
    pub enc_solver_lo: [u8; 32],
    pub enc_solver_hi: [u8; 32],
    pub enc_fill_amount: [u8; 32],
}

// ── Instruction accounts ──────────────────────────────────────────────────────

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
    /// Token vault owned by the intent PDA. Holds token_in until settlement.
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
    /// Anyone can trigger settlement — keeper, solver, or user. Pays the Arcium fee.
    #[account(mut)]
    pub caller: Signer<'info>,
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
    /// CHECK: mempool_account, checked by arcium program.
    pub mempool_account: UncheckedAccount<'info>,
    #[account(mut, address = derive_execpool_pda!(mxe_account, ErrorCode::ClusterNotSet))]
    /// CHECK: executing_pool, checked by arcium program.
    pub executing_pool: UncheckedAccount<'info>,
    #[account(mut, address = derive_comp_pda!(computation_offset, mxe_account, ErrorCode::ClusterNotSet))]
    /// CHECK: computation_account, checked by arcium program.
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
    /// CHECK: computation_account, checked by arcium program.
    pub computation_account: UncheckedAccount<'info>,
    #[account(address = derive_cluster_pda!(mxe_account, ErrorCode::ClusterNotSet))]
    pub cluster_account: Account<'info, Cluster>,
    #[account(address = ::anchor_lang::solana_program::sysvar::instructions::ID)]
    /// CHECK: instructions_sysvar, checked by account constraint.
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
    /// CHECK: pubkey is validated via intent.user has_one constraint above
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
    /// Winner receives token_in from the vault
    #[account(
        mut,
        associated_token::mint = token_in_mint,
        associated_token::authority = winner,
    )]
    pub winner_token_in: Account<'info, TokenAccount>,
    /// Winner sends token_out to pay the user
    #[account(
        mut,
        associated_token::mint = token_out_mint,
        associated_token::authority = winner,
    )]
    pub winner_token_out: Account<'info, TokenAccount>,
    /// User receives token_out (init_if_needed: winner pays rent if ATA missing)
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
    /// Anyone can call refund — keeper, solver, or user. Tokens always return to intent.user.
    #[account(mut)]
    pub caller: Signer<'info>,
    /// CHECK: validated via has_one on intent below — tokens are always sent to this key.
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

// ── Comp def init struct ──────────────────────────────────────────────────────

#[init_computation_definition_accounts("determine_winner", payer)]
#[derive(Accounts)]
pub struct InitDetermineWinnerCompDef<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, address = derive_mxe_pda!())]
    pub mxe_account: Box<Account<'info, MXEAccount>>,
    #[account(mut)]
    /// CHECK: comp_def_account, checked by arcium program.
    pub comp_def_account: UncheckedAccount<'info>,
    #[account(mut, address = derive_mxe_lut_pda!(mxe_account.lut_offset_slot))]
    /// CHECK: address_lookup_table, checked by arcium program.
    pub address_lookup_table: UncheckedAccount<'info>,
    #[account(address = LUT_PROGRAM_ID)]
    /// CHECK: lut_program is the Address Lookup Table program.
    pub lut_program: UncheckedAccount<'info>,
    pub arcium_program: Program<'info, Arcium>,
    pub system_program: Program<'info, System>,
}

// ─── Events ───────────────────────────────────────────────────────────────────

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

// ─── Errors ───────────────────────────────────────────────────────────────────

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
    #[msg("No bids placed")]
    NoBids,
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
}
