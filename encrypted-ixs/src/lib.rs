use arcis::*;

#[encrypted]
mod circuits {
    use arcis::*;

    pub struct SolverBid {
        pub bidder: SerializedSolanaPublicKey,
        pub fill_amount: u64,
    }

    pub struct IntentResult {
        pub winner: SerializedSolanaPublicKey,
        pub fill_amount: u64,
    }

    /// Batch winner determination.
    ///
    /// All 10 slots are always passed. Empty slots are padded by repeating b0's
    /// data (max-finding is idempotent under repetition, so the real winner is
    /// always found). The user's encrypted min_fill is checked obliviously:
    /// if the best fill_amount < min_fill, zeros are returned (no winner).
    #[instruction]
    pub fn determine_winner(
        min_fill_ctxt: Enc<Shared, u64>,
        b0: Enc<Shared, SolverBid>,
        b1: Enc<Shared, SolverBid>,
        b2: Enc<Shared, SolverBid>,
        b3: Enc<Shared, SolverBid>,
        b4: Enc<Shared, SolverBid>,
        b5: Enc<Shared, SolverBid>,
        b6: Enc<Shared, SolverBid>,
        b7: Enc<Shared, SolverBid>,
        b8: Enc<Shared, SolverBid>,
        b9: Enc<Shared, SolverBid>,
    ) -> IntentResult {
        let min_fill = min_fill_ctxt.to_arcis();

        // Decrypt and collect all bids. The loop below is statically unrolled
        // by the Arcis compiler — same circuit as writing 9 ifs by hand.
        let bids = [
            b0.to_arcis(), b1.to_arcis(), b2.to_arcis(), b3.to_arcis(),
            b4.to_arcis(), b5.to_arcis(), b6.to_arcis(), b7.to_arcis(),
            b8.to_arcis(), b9.to_arcis(),
        ];

        // Find the highest bid. Strict > means first submitter wins ties.
        // Track lo/hi separately as u128 (Copy) to avoid moving out of the array.
        let mut best_fill = bids[0].fill_amount;
        let mut best_low = bids[0].bidder.lo;
        let mut best_high = bids[0].bidder.hi;

        for i in 1..10 {
            if bids[i].fill_amount > best_fill {
                best_fill = bids[i].fill_amount;
                best_low = bids[i].bidder.lo;
                best_high = bids[i].bidder.hi;
            }
        }

        // Oblivious min_fill gate: if best_fill < min_fill → no winner (zeros).
        let mut winner = SerializedSolanaPublicKey { lo: 0u128, hi: 0u128 };
        let mut final_fill = 0u64;

        if best_fill >= min_fill {
            winner = SerializedSolanaPublicKey { lo: best_low, hi: best_high };
            final_fill = best_fill;
        }

        IntentResult {
            winner,
            fill_amount: final_fill,
        }
        .reveal()
    }
}
