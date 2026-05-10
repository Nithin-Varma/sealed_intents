use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, CloseAccount, Mint, Token, TokenAccount, Transfer};
use arcium_anchor::prelude::*;
use arcium_client::idl::arcium::types::{CircuitSource, OffChainCircuitSource};
use arcium_client::idl::arcium::types::CallbackAccount;
use arcium_macros::circuit_hash;

const MAX_BIDS: usize = 10;
const COMP_DEF_OFFSET_DETERMINE_WINNER: u32 = comp_def_offset("determine_winner");
const EXECUTION_WINDOW: i64 = 3600; // 1 hour for winner to execute after MPC reveals them
const NO_WINNING_BID_INDEX: u8 = u8::MAX;

// enc_min_fill starts at byte 180 of IntentAccount (including 8-byte discriminator).
// Layout: discriminator(8)+bump(1)+user(32)+recipient(32)+amount_in(8)+end_time(8)+
//         bid_count(1)+status(1)+winner(32)+winning_bid_index(1)+fill_amount(8)+
//         user_pubkey(32)+min_fill_nonce(16) = 180
// This offset is hardcoded into the ArgBuilder so it must never move.
const ENC_MIN_FILL_OFFSET: u32 = 180;

// enc_solver_lo, enc_solver_hi, enc_fill_amount are 3 × 32 bytes starting at byte 122 of BidAccount.
const BID_ENC_OFFSET: u32 = 122;
const BID_ENC_SIZE: u32 = 96;

declare_id!("4ScCJZ47tYB9RERK9Eyb6nLBsMcA51wykhYHomMUJgSt");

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

    // Registers the offchain determine_winner circuit definition with Arcium.
    pub fn init_determine_winner_comp_def(ctx: Context<InitDetermineWinnerCompDef>) -> Result<()> {
        init_comp_def(
            ctx.accounts,
            Some(CircuitSource::OffChain(OffChainCircuitSource {
                source: env!("DETERMINE_WINNER_CIRCUIT_URL").to_string(),
                hash: circuit_hash!("determine_winner"),
            })),
            None,
        )?;
        Ok(())
    }

    // Creates a funded intent vault and stores the user's encrypted minimum fill.
    pub fn create_intent(
        ctx: Context<CreateIntent>,
        nonce: u64,             // Random u64 from client — makes intent PDA unique per swap
        amount_in: u64,
        duration: i64,
        recipient: Pubkey,      // Where token_out lands — user's wallet or Umbra derived address
        user_pubkey: [u8; 32],  // X25519 ephemeral pubkey for min_fill ECDH
        min_fill_nonce: u128,   // Rescue cipher nonce
        enc_min_fill: [u8; 32], // Rescue-encrypted minimum fill amount
    ) -> Result<()> {
        require!(amount_in > 0, ErrorCode::InvalidAmount);
        require!(duration > 0, ErrorCode::InvalidDuration);

        let intent = &mut ctx.accounts.intent;
        intent.bump = ctx.bumps.intent;
        intent.nonce = nonce;
        intent.user = ctx.accounts.user.key();
        intent.recipient = recipient;
        intent.token_in_mint = ctx.accounts.token_in_mint.key();
        intent.token_out_mint = ctx.accounts.token_out_mint.key();
        intent.amount_in = amount_in;
        let clock = Clock::get()?;
        intent.end_time = clock
            .unix_timestamp
            .checked_add(duration)
            .ok_or(ErrorCode::InvalidDuration)?;
        intent.bid_count = 0;
        intent.status = IntentStatus::Open;
        intent.winner = [0u8; 32];
        intent.winning_bid_index = NO_WINNING_BID_INDEX;
        intent.fill_amount = 0;
        intent.execution_deadline = 0;
        intent.user_pubkey = user_pubkey;
        intent.min_fill_nonce = min_fill_nonce;
        intent.enc_min_fill = enc_min_fill;
        intent.vault_bump = ctx.bumps.vault;
        intent.bidders = Vec::new();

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

    // Records one encrypted solver bid without triggering MPC.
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
        // Solver-keyed PDAs make double-bidding impossible at the account level,
        // but this gives a clearer error than ConstraintSeeds.
        require!(
            !intent.bidders.contains(&ctx.accounts.solver.key()),
            ErrorCode::AlreadyBid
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
        intent.bidders.push(ctx.accounts.solver.key());
        intent.bid_count = bid_index
            .checked_add(1)
            .ok_or(ErrorCode::BidCountOverflow)?;

        emit!(BidSubmittedEvent {
            intent: intent.key(),
            bid_count: intent.bid_count,
        });

        Ok(())
    }

    // Closes bidding after the deadline so the batch MPC job can be queued.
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

    // Queues one batch MPC computation using bid PDAs passed in submission order.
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
                winning_bid_index: NO_WINNING_BID_INDEX,
                fill_amount: 0,
            });
            return Ok(());
        }

        // Lock immediately — any second call will see Determining and be rejected.
        ctx.accounts.intent.status = IntentStatus::Determining;

        // Extract bidders list before the loop (avoids borrow conflict with intent.status write above).
        let bidders = ctx.accounts.intent.bidders.clone();

        let mut bids: Vec<(Pubkey, [u8; 32], u128)> = Vec::with_capacity(bid_count);
        for (i, acc_info) in ctx.remaining_accounts.iter().enumerate() {
            require!(acc_info.owner == &crate::ID, ErrorCode::InvalidBidAccount);
            // Solver-keyed PDAs: derive from the i-th bidder's pubkey (stored in order).
            let bidder = bidders[i];
            let expected_bid_key = Pubkey::find_program_address(
                &[b"bid", intent_key.as_ref(), bidder.as_ref()],
                &crate::ID,
            )
            .0;
            require!(acc_info.key() == expected_bid_key, ErrorCode::InvalidBidAccount);

            let bid = {
                let data = acc_info.try_borrow_data()?;
                BidAccount::try_deserialize(&mut &data[..])?
            };
            require!(bid.intent == intent_key, ErrorCode::InvalidBidAccount);
            require!(bid.solver == bidder, ErrorCode::InvalidBidAccount);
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

    // Applies the MPC output by recording the winning bid index and fill amount.
    #[arcium_callback(encrypted_ix = "determine_winner")]
    pub fn determine_winner_callback(
        ctx: Context<DetermineWinnerCallback>,
        output: SignedComputationOutputs<DetermineWinnerOutput>,
    ) -> Result<()> {
        let (winning_bid_index_raw, fill_amount) = match output.verify_output(
            &ctx.accounts.cluster_account,
            &ctx.accounts.computation_account,
        ) {
            Ok(DetermineWinnerOutput { field_0: output_fields }) => {
                (output_fields.field_0, output_fields.field_1)
            }
            Err(_) => {
                let intent_key = ctx.accounts.intent.key();
                ctx.accounts.intent.status = IntentStatus::BiddingClosed;
                emit!(ComputationAbortedEvent { intent: intent_key });
                return Ok(());
            }
        };
        let winning_bid_index =
            u8::try_from(winning_bid_index_raw).map_err(|_| ErrorCode::AbortedComputation)?;

        let intent_key = ctx.accounts.intent.key();
        let intent = &mut ctx.accounts.intent;

        if fill_amount == 0 || winning_bid_index == NO_WINNING_BID_INDEX {
            // No bid met the user's min_fill — MPC returns zero winner.
            intent.winner = [0u8; 32];
            intent.winning_bid_index = NO_WINNING_BID_INDEX;
            intent.status = IntentStatus::Failed;
        } else {
            intent.winner = [0u8; 32];
            intent.winning_bid_index = winning_bid_index;
            intent.fill_amount = fill_amount;
            intent.execution_deadline = Clock::get()?.unix_timestamp + EXECUTION_WINDOW;
            intent.status = IntentStatus::Settled;
        }

        emit!(WinnerRevealedEvent {
            intent: intent_key,
            winning_bid_index: intent.winning_bid_index,
            fill_amount,
        });

        Ok(())
    }

    // Settles the swap by moving token_out from the winner and token_in from the vault.
    pub fn execute_swap(ctx: Context<ExecuteSwap>) -> Result<()> {
        let intent = &ctx.accounts.intent;

        require!(
            Clock::get()?.unix_timestamp <= intent.execution_deadline,
            ErrorCode::ExecutionDeadlinePassed
        );
        require!(ctx.accounts.bid.intent == ctx.accounts.intent.key(), ErrorCode::Unauthorized);
        // Verify winner is the solver stored at winning_bid_index in intent.bidders.
        let winning_bidder = intent
            .bidders
            .get(intent.winning_bid_index as usize)
            .copied()
            .ok_or(ErrorCode::Unauthorized)?;
        require!(ctx.accounts.winner.key() == winning_bidder, ErrorCode::Unauthorized);
        require!(ctx.accounts.bid.solver == ctx.accounts.winner.key(), ErrorCode::Unauthorized);

        let fill_amount = intent.fill_amount;
        let amount_in = intent.amount_in;
        let user_key = intent.user;
        let bump = intent.bump;
        let nonce_bytes = intent.nonce.to_le_bytes();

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
        let seeds: &[&[u8]] = &[b"intent", user_key.as_ref(), &nonce_bytes, &[bump]];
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

        ctx.accounts.intent.winner = ctx.accounts.winner.key().to_bytes();
        ctx.accounts.intent.status = IntentStatus::Executed;

        emit!(SwapExecutedEvent {
            intent: ctx.accounts.intent.key(),
            winner: ctx.accounts.winner.key(),
            recipient: ctx.accounts.recipient.key(),
            amount_in,
            fill_amount,
        });

        // Close the (now empty) vault — rent goes to winner.
        token::close_account(CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            CloseAccount {
                account:     ctx.accounts.vault.to_account_info(),
                destination: ctx.accounts.winner.to_account_info(),
                authority:   ctx.accounts.intent.to_account_info(),
            },
            &[&[b"intent", user_key.as_ref(), &nonce_bytes, &[bump]]],
        ))?;

        Ok(())
    }

    // Returns escrowed token_in to the user after failure or an expired execution window.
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
        let nonce_bytes = intent.nonce.to_le_bytes();

        // Must include nonce — intent PDA is now derived with [b"intent", user, nonce, bump]
        let seeds: &[&[u8]] = &[b"intent", user_key.as_ref(), &nonce_bytes, &[bump]];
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

        // Close the (now empty) vault — rent goes to caller.
        token::close_account(CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            CloseAccount {
                account:     ctx.accounts.vault.to_account_info(),
                destination: ctx.accounts.caller.to_account_info(),
                authority:   ctx.accounts.intent.to_account_info(),
            },
            &[&[b"intent", user_key.as_ref(), &nonce_bytes, &[bump]]],
        ))?;

        Ok(())
    }
}

// ── Account structs ───────────────────────────────────────────────────────────

#[account]
#[derive(InitSpace)]
pub struct IntentAccount {
    pub bump: u8,
    pub user: Pubkey,         // wallet address — owner and PDA seed
    pub recipient: Pubkey,    // token_out destination — user's wallet or Umbra derived address
    pub amount_in: u64,
    pub end_time: i64,
    pub bid_count: u8,
    pub status: IntentStatus,
    pub winner: [u8; 32],
    pub winning_bid_index: u8,
    pub fill_amount: u64,
    pub user_pubkey: [u8; 32],  // X25519 ephemeral key used to encrypt min_fill
    pub min_fill_nonce: u128,
    pub enc_min_fill: [u8; 32], // ← must stay at byte offset 180 (ENC_MIN_FILL_OFFSET)
    pub token_in_mint: Pubkey,
    pub token_out_mint: Pubkey,
    pub execution_deadline: i64,
    pub vault_bump: u8,
    pub nonce: u64,
    // Ordered list of solver pubkeys who submitted bids — index matches bid_index.
    // Solver-keyed PDAs use [b"bid", intent, solver] so there is no race condition:
    // each solver owns exactly one slot, init fails cleanly if they try to double-bid.
    #[max_len(10)]
    pub bidders: Vec<Pubkey>,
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
#[instruction(nonce: u64)]  // exposes nonce to the seeds constraint below
pub struct CreateIntent<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    pub token_in_mint: Account<'info, Mint>,
    pub token_out_mint: Account<'info, Mint>,
    #[account(
        init,
        payer = user,
        space = 8 + IntentAccount::INIT_SPACE,
        seeds = [b"intent", user.key().as_ref(), &nonce.to_le_bytes()],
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
    // Solver-keyed PDA: one bid slot per solver per intent.
    // If a solver tries to bid twice, `init` fails with "already in use" — no marker needed.
    #[account(
        init,
        payer = solver,
        space = 8 + BidAccount::INIT_SPACE,
        seeds = [b"bid", intent.key().as_ref(), solver.key().as_ref()],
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
        constraint = intent.status == IntentStatus::Settled @ ErrorCode::NotSettled,
        // No close = user here — keep the account alive so the frontend can display "Executed" status.
        // Deleting it immediately made executed intents vanish from the UI before the user could see them.
    )]
    pub intent: Account<'info, IntentAccount>,
    /// CHECK: validated via has_one on intent.
    pub user: UncheckedAccount<'info>,
    /// CHECK: must match intent.recipient — token_out lands here (main wallet or Umbra derived address).
    #[account(constraint = recipient.key() == intent.recipient @ ErrorCode::Unauthorized)]
    pub recipient: UncheckedAccount<'info>,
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
    // Solver-keyed bid PDA: derived from winner's pubkey, not the bid index.
    #[account(
        seeds = [b"bid", intent.key().as_ref(), winner.key().as_ref()],
        bump = bid.bump,
    )]
    pub bid: Account<'info, BidAccount>,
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
    // token_out destination ATA — owned by intent.recipient (main wallet or Umbra derived address).
    // Solver must pre-create this ATA before calling execute_swap (via getOrCreateAssociatedTokenAccount).
    // Removed init_if_needed to avoid BPF stack overflow — combined with the other complex
    // account constraints, init_if_needed's generated validation code exceeded the 4KB frame limit.
    #[account(
        mut,
        associated_token::mint = token_out_mint,
        associated_token::authority = recipient,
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
    // No close = caller here — keep the account alive so the frontend can display "Failed" status.
    // Same rationale as ExecuteSwap: deleting immediately makes the intent vanish from the UI.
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
    pub winning_bid_index: u8,
    pub fill_amount: u64,
}

#[event]
pub struct ComputationAbortedEvent {
    pub intent: Pubkey,
}

#[event]
pub struct SwapExecutedEvent {
    pub intent: Pubkey,
    pub winner: Pubkey,
    pub recipient: Pubkey,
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
    #[msg("Solver has already submitted a bid for this intent")]
    AlreadyBid,
}
