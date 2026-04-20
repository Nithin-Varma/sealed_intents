use anchor_lang::prelude::*;
use arcium_anchor::prelude::*;
use arcium_client::idl::arcium::types::CallbackAccount;

/// Maximum number of bids the circuit can process in one MPC call.
/// Empty slots are padded by repeating bid[0].
const MAX_BIDS: usize = 10;

/// Only one computation definition — for the single batch MPC at settlement.
const COMP_DEF_OFFSET_DETERMINE_WINNER: u32 = comp_def_offset("determine_winner");

// ── IntentAccount byte layout (including 8-byte Anchor discriminator) ────────
// [0..8]    discriminator
// [8]       bump: u8
// [9..41]   user: Pubkey
// [41..49]  amount_in: u64
// [49..57]  end_time: i64
// [57]      bid_count: u8
// [58]      status: IntentStatus
// [59..91]  winner: [u8; 32]
// [91..99]  fill_amount: u64
// [99..131] user_pubkey: [u8; 32]   (X25519 ephemeral key for min_fill ECDH)
// [131..147] min_fill_nonce: u128
// [147..179] enc_min_fill: [u8; 32]
const ENC_MIN_FILL_OFFSET: u32 = 147;

// ── BidAccount byte layout ────────────────────────────────────────────────────
// [0..8]    discriminator
// [8]       bump: u8
// [9..41]   intent: Pubkey
// [41..73]  solver: Pubkey
// [73]      bid_index: u8
// [74..106] solver_pubkey: [u8; 32]  (X25519 ephemeral key for ECDH)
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
    Settled,
    Failed, // All bids were below the user's hidden min_fill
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

    /// User opens a swap intent. No MPC needed — intent state is initialised
    /// immediately. The user's minimum acceptable fill amount is kept private:
    /// they encrypt it client-side with the MXE's X25519 public key and pass
    /// the ciphertext here.
    pub fn create_intent(
        ctx: Context<CreateIntent>,
        amount_in: u64,
        duration: i64,
        user_pubkey: [u8; 32],   // X25519 ephemeral pubkey used for ECDH
        min_fill_nonce: u128,    // Rescue cipher nonce
        enc_min_fill: [u8; 32],  // encrypted min_fill_amount
    ) -> Result<()> {
        let intent = &mut ctx.accounts.intent;
        intent.bump = ctx.bumps.intent;
        intent.user = ctx.accounts.user.key();
        intent.amount_in = amount_in;
        let clock = Clock::get()?;
        intent.end_time = clock.unix_timestamp + duration;
        intent.bid_count = 0;
        intent.status = IntentStatus::Open;
        intent.winner = [0u8; 32];
        intent.fill_amount = 0;
        intent.user_pubkey = user_pubkey;
        intent.min_fill_nonce = min_fill_nonce;
        intent.enc_min_fill = enc_min_fill;

        let intent_key = intent.key();
        let user = intent.user;
        let end_time = intent.end_time;

        emit!(IntentCreatedEvent {
            intent: intent_key,
            user,
            amount_in,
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
    pub fn determine_winner(
        ctx: Context<DetermineWinner>,
        computation_offset: u64,
    ) -> Result<()> {
        // Snapshot what we need before any borrows
        let intent_key = ctx.accounts.intent.key();
        let user_pubkey = ctx.accounts.intent.user_pubkey;
        let min_fill_nonce = ctx.accounts.intent.min_fill_nonce;
        let bid_count = ctx.accounts.intent.bid_count as usize;
        let status = ctx.accounts.intent.status;

        require!(status == IntentStatus::BiddingClosed, ErrorCode::BiddingNotClosed);
        require!(bid_count > 0, ErrorCode::NoBids);
        require!(
            ctx.remaining_accounts.len() == bid_count,
            ErrorCode::WrongBidCount
        );

        // Deserialize and verify each BidAccount from remaining_accounts.
        // We store (on-chain pubkey, solver_pubkey X25519, nonce) for the ArgBuilder.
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

        // Build MPC args: min_fill first, then MAX_BIDS bid slots.
        // Empty slots beyond bid_count are padded by repeating bids[0].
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

        // fill_amount == 0 means the circuit found no bid meeting the min_fill
        if fill_amount == 0 {
            intent.status = IntentStatus::Failed;
        } else {
            intent.winner = winner;
            intent.fill_amount = fill_amount;
            intent.status = IntentStatus::Settled;
        }

        emit!(WinnerRevealedEvent {
            intent: intent_key,
            winner,
            fill_amount,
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
    #[account(
        init,
        payer = user,
        space = 8 + IntentAccount::INIT_SPACE,
        seeds = [b"intent", user.key().as_ref()],
        bump,
    )]
    pub intent: Account<'info, IntentAccount>,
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

#[queue_computation_accounts("determine_winner", user)]
#[derive(Accounts)]
#[instruction(computation_offset: u64)]
pub struct DetermineWinner<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(mut, has_one = user @ ErrorCode::Unauthorized)]
    pub intent: Box<Account<'info, IntentAccount>>,
    #[account(
        init_if_needed,
        space = 9,
        payer = user,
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
}
