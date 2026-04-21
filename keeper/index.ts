/**
 * Sealed-Intent Keeper Bot
 *
 * Automates the post-creation lifecycle for every intent:
 *   1. close_bidding   — when end_time has passed
 *   2. determine_winner — one MPC call to settle the auction
 *   3. refund_user      — if no winner, or winner missed execution_deadline
 *
 * The winning solver handles execute_swap themselves (they know they won
 * because the WinnerRevealedEvent shows their pubkey).
 *
 * Usage:
 *   ANCHOR_WALLET=~/.config/solana/id.json \
 *   ANCHOR_PROVIDER_URL=https://api.devnet.solana.com \
 *   npx ts-node keeper/index.ts
 */

import * as anchor from "@coral-xyz/anchor";
import { Program, BN } from "@coral-xyz/anchor";
import { PublicKey, Connection, LAMPORTS_PER_SOL } from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  getArciumEnv,
  getCompDefAccOffset,
  getMXEAccAddress,
  getMempoolAccAddress,
  getCompDefAccAddress,
  getExecutingPoolAccAddress,
  getComputationAccAddress,
  getClusterAccAddress,
  awaitComputationFinalization,
} from "@arcium-hq/client";
import { randomBytes } from "crypto";
import * as fs from "fs";
import * as os from "os";
import { SealedBidAuction } from "../target/types/sealed_bid_auction";

// ── Config ─────────────────────────────────────────────────────────────────────

const POLL_INTERVAL_MS = 10_000; // check every 10 seconds
const LOG_PREFIX = "[keeper]";

function log(...args: unknown[]) {
  console.log(new Date().toISOString(), LOG_PREFIX, ...args);
}

// ── Main ───────────────────────────────────────────────────────────────────────

async function main() {
  // Wallet — keeper pays tx fees for close_bidding, determine_winner, refund_user
  const walletPath = process.env.KEEPER_WALLET ?? `${os.homedir()}/.config/solana/id.json`;
  const raw = fs.readFileSync(walletPath);
  const keeperKeypair = anchor.web3.Keypair.fromSecretKey(
    new Uint8Array(JSON.parse(raw.toString()))
  );

  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.SealedBidAuction as Program<SealedBidAuction>;

  const arciumEnv = getArciumEnv();
  const clusterAccount = getClusterAccAddress(arciumEnv.arciumClusterOffset);

  log("Keeper started. Pubkey:", keeperKeypair.publicKey.toBase58());
  log("Polling every", POLL_INTERVAL_MS / 1000, "seconds...");

  // Track in-flight MPC computations so we don't double-trigger
  const inFlightComputations = new Set<string>();

  while (true) {
    try {
      await tick(program, provider, arciumEnv, clusterAccount, keeperKeypair, inFlightComputations);
    } catch (err) {
      log("ERROR in tick:", err);
    }
    await sleep(POLL_INTERVAL_MS);
  }
}

async function tick(
  program: Program<SealedBidAuction>,
  provider: anchor.AnchorProvider,
  arciumEnv: ReturnType<typeof getArciumEnv>,
  clusterAccount: PublicKey,
  keeper: anchor.web3.Keypair,
  inFlightComputations: Set<string>
) {
  // Fetch all intent accounts
  const intents = await program.account.intentAccount.all();
  const now = Math.floor(Date.now() / 1000);

  for (const { publicKey: intentPDA, account: intent } of intents) {
    const key = intentPDA.toBase58();

    // ── close_bidding ──────────────────────────────────────────────────────
    if (
      "open" in intent.status &&
      now >= intent.endTime.toNumber()
    ) {
      log(`[${key.slice(0, 8)}] Closing bidding window...`);
      try {
        await program.methods
          .closeBidding()
          .accountsPartial({ intent: intentPDA })
          .rpc({ commitment: "confirmed" });
        log(`[${key.slice(0, 8)}] ✓ Bidding closed (${intent.bidCount} bids)`);
      } catch (e: any) {
        // May race with another keeper instance — ignore if already closed
        if (!e.message?.includes("IntentNotOpen")) throw e;
      }
      continue; // re-fetch on next tick
    }

    // ── determine_winner ────────────────────────────────────────────────────
    if ("biddingClosed" in intent.status) {
      if (inFlightComputations.has(key)) {
        log(`[${key.slice(0, 8)}] MPC in-flight, skipping...`);
        continue;
      }

      log(`[${key.slice(0, 8)}] Triggering MPC (${intent.bidCount} bids)...`);

      // Collect bid PDAs in order
      const bidPDAs: PublicKey[] = [];
      for (let i = 0; i < intent.bidCount; i++) {
        const [bidPDA] = PublicKey.findProgramAddressSync(
          [Buffer.from("bid"), intentPDA.toBuffer(), Buffer.from([i])],
          program.programId
        );
        bidPDAs.push(bidPDA);
      }

      const compOffset = new BN(randomBytes(8), "hex");

      try {
        await program.methods
          .determineWinner(compOffset)
          .accountsPartial({
            caller:             keeper.publicKey,
            intent:             intentPDA,
            computationAccount: getComputationAccAddress(arciumEnv.arciumClusterOffset, compOffset),
            clusterAccount,
            mxeAccount:         getMXEAccAddress(program.programId),
            mempoolAccount:     getMempoolAccAddress(arciumEnv.arciumClusterOffset),
            executingPool:      getExecutingPoolAccAddress(arciumEnv.arciumClusterOffset),
            compDefAccount:     getCompDefAccAddress(
              program.programId,
              Buffer.from(getCompDefAccOffset("determine_winner")).readUInt32LE()
            ),
          })
          .remainingAccounts(
            bidPDAs.map((pubkey) => ({ pubkey, isWritable: false, isSigner: false }))
          )
          .signers([keeper])
          .rpc({ skipPreflight: true, commitment: "confirmed" });

        inFlightComputations.add(key);
        log(`[${key.slice(0, 8)}] MPC queued — awaiting callback...`);

        // Wait for MPC result in background
        awaitComputationFinalization(provider, compOffset, program.programId, "confirmed")
          .then(() => {
            inFlightComputations.delete(key);
            log(`[${key.slice(0, 8)}] MPC finalized ✓`);
          })
          .catch((err) => {
            inFlightComputations.delete(key);
            log(`[${key.slice(0, 8)}] MPC finalization error:`, err);
          });
      } catch (e: any) {
        // If status flipped to Determining between fetch and now, someone else triggered it
        if (!e.message?.includes("BiddingNotClosed")) throw e;
      }
      continue;
    }

    // ── refund_user ──────────────────────────────────────────────────────────
    const isExpiredSettled =
      "settled" in intent.status &&
      now > intent.executionDeadline.toNumber();
    const isFailed = "failed" in intent.status;

    if (isExpiredSettled || isFailed) {
      log(`[${key.slice(0, 8)}] Issuing refund (${isExpiredSettled ? "expired" : "no winner"})...`);

      const userKey = intent.user;
      const tokenInMint = intent.tokenInMint;

      const [vaultPDA] = PublicKey.findProgramAddressSync(
        [Buffer.from("vault"), intentPDA.toBuffer()],
        program.programId
      );

      const userTokenIn = getAssociatedTokenAddressSync(tokenInMint, userKey);

      try {
        await program.methods
          .refundUser()
          .accountsPartial({
            caller:              keeper.publicKey,
            user:                userKey,
            intent:              intentPDA,
            tokenInMint:         tokenInMint,
            vault:               vaultPDA,
            userTokenIn:         userTokenIn,
            tokenProgram:        TOKEN_PROGRAM_ID,
            associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          })
          .signers([keeper])
          .rpc({ commitment: "confirmed" });

        log(`[${key.slice(0, 8)}] ✓ Refunded ${intent.amountIn.toString()} tokens → user`);
      } catch (e: any) {
        if (!e.message?.includes("NotRefundable")) throw e;
      }
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

main().catch((err) => {
  console.error("Fatal keeper error:", err);
  process.exit(1);
});
