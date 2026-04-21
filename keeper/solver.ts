/**
 * Reference Solver Bot
 *
 * Lifecycle:
 *   1. Watch create_intent events → encrypt & submit a bid if interested
 *   2. Watch bidding_closed events → immediately race to call determine_winner
 *      (pays MPC fee, hoping to be the winner — self-funded by profit motive)
 *   3. Watch winner_revealed events → if we won, call execute_swap
 *
 * The solver never needs to poll. Pure event-driven.
 *
 * Usage:
 *   ANCHOR_WALLET=~/.config/solana/id.json \
 *   ANCHOR_PROVIDER_URL=https://api.devnet.solana.com \
 *   npx ts-node keeper/solver.ts
 */

import * as anchor from "@coral-xyz/anchor";
import { Program, BN } from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  getOrCreateAssociatedTokenAccount,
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
  getMXEPublicKey,
  RescueCipher,
  deserializeLE,
  x25519,
} from "@arcium-hq/client";
import { randomBytes } from "crypto";
import * as fs from "fs";
import * as os from "os";
import { SealedBidAuction } from "../target/types/sealed_bid_auction";

// ── Config ─────────────────────────────────────────────────────────────────────

/** Minimum token_out fill amount the solver is willing to offer, per token_in unit.
 *  Adjust this based on your pricing model / inventory. */
const SOLVER_FILL_RATE = 0.9; // offer 0.9 token_out per token_in (10% margin)

const LOG_PREFIX = "[solver]";
function log(...args: unknown[]) {
  console.log(new Date().toISOString(), LOG_PREFIX, ...args);
}

// ── Split 32-byte pubkey into two u128s (little-endian) ───────────────────────

function splitPubkeyToU128s(pubkey: Uint8Array): { lo: bigint; hi: bigint } {
  const buf = Buffer.from(pubkey);
  let lo = BigInt(0);
  let hi = BigInt(0);
  for (let i = 0; i < 16; i++) lo |= BigInt(buf[i]) << BigInt(8 * i);
  for (let i = 0; i < 16; i++) hi |= BigInt(buf[i + 16]) << BigInt(8 * i);
  return { lo, hi };
}

// ── Main ───────────────────────────────────────────────────────────────────────

async function main() {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = anchor.workspace.SealedBidAuction as Program<SealedBidAuction>;

  const walletPath = process.env.SOLVER_WALLET ?? `${os.homedir()}/.config/solana/id.json`;
  const raw = fs.readFileSync(walletPath);
  const solverKeypair = anchor.web3.Keypair.fromSecretKey(
    new Uint8Array(JSON.parse(raw.toString()))
  );

  const arciumEnv = getArciumEnv();
  const clusterAccount = getClusterAccAddress(arciumEnv.arciumClusterOffset);

  // Fetch the MXE X25519 public key (used to encrypt bids)
  const mxePublicKey = await getMXEPublicKey(provider, program.programId);
  if (!mxePublicKey) throw new Error("Could not fetch MXE public key");

  log("Solver started. Pubkey:", solverKeypair.publicKey.toBase58());

  // Track which intents we have bid on: intentKey → { bidIndex, bidPDA }
  const myBids = new Map<string, { bidIndex: number; bidPDA: PublicKey }>();

  // Track in-flight MPC calls to avoid double-triggering
  const inFlightMPC = new Set<string>();

  type Event = anchor.IdlEvents<(typeof program)["idl"]>;

  // ── Event: IntentCreated — decide whether to bid ─────────────────────────────
  program.addEventListener("intentCreatedEvent", async (event: Event["intentCreatedEvent"]) => {
    const intentKey = event.intent.toBase58();
    log(`[${intentKey.slice(0, 8)}] New intent: ${event.amountIn.toString()} token_in`);

    // Pricing: offer SOLVER_FILL_RATE token_out per token_in
    const fillAmount = BigInt(Math.floor(event.amountIn.toNumber() * SOLVER_FILL_RATE));
    if (fillAmount === BigInt(0)) {
      log(`[${intentKey.slice(0, 8)}] Skipping — fill amount too small`);
      return;
    }

    try {
      const bidIndex = await submitBid(
        program, provider, solverKeypair, mxePublicKey,
        event.intent, fillAmount
      );
      myBids.set(intentKey, {
        bidIndex,
        bidPDA: deriveBidPDA(program.programId, event.intent, bidIndex),
      });
      log(`[${intentKey.slice(0, 8)}] Bid submitted: fill_amount=${fillAmount}`);
    } catch (e: any) {
      log(`[${intentKey.slice(0, 8)}] Bid failed:`, e.message ?? e);
    }
  });

  // ── Event: BiddingClosed — race to trigger MPC ────────────────────────────
  //
  // Every solver that submitted a bid tries to call determine_winner immediately.
  // The first one wins. Status flips to Determining, so subsequent calls fail
  // cheaply with BiddingNotClosed — only one MPC computation is ever queued.
  //
  // Why pay the MPC fee? If we win, we get amount_in tokens worth far more.
  // If we lose, we paid a small fee for nothing — but we didn't know that yet.
  program.addEventListener("biddingClosedEvent", async (event: Event["biddingClosedEvent"]) => {
    const intentKey = event.intent.toBase58();

    if (!myBids.has(intentKey)) {
      // We didn't bid on this intent — not our race to win
      return;
    }
    if (inFlightMPC.has(intentKey)) {
      return; // our own call already queued
    }

    log(`[${intentKey.slice(0, 8)}] Bidding closed (${event.bidCount} bids) — racing to settle!`);

    inFlightMPC.add(intentKey);

    try {
      await triggerDetermineWinner(
        program, provider, solverKeypair, arciumEnv, clusterAccount,
        event.intent, event.bidCount
      );
      log(`[${intentKey.slice(0, 8)}] determine_winner queued — awaiting MPC result...`);
    } catch (e: any) {
      inFlightMPC.delete(intentKey);
      if (e.message?.includes("BiddingNotClosed") || e.message?.includes("Determining")) {
        log(`[${intentKey.slice(0, 8)}] Another solver won the race — waiting for result`);
      } else {
        log(`[${intentKey.slice(0, 8)}] determine_winner failed:`, e.message ?? e);
      }
    }
  });

  // ── Event: WinnerRevealed — execute swap if we won ────────────────────────
  program.addEventListener("winnerRevealedEvent", async (event: Event["winnerRevealedEvent"]) => {
    const intentKey = event.intent.toBase58();
    inFlightMPC.delete(intentKey);

    const winnerBytes = Buffer.from(event.winner);
    const myBytes = Buffer.from(solverKeypair.publicKey.toBytes());

    if (!winnerBytes.equals(myBytes)) {
      log(`[${intentKey.slice(0, 8)}] We did not win this auction`);
      myBids.delete(intentKey);
      return;
    }

    log(`[${intentKey.slice(0, 8)}] 🏆 WE WON! Executing swap (fill=${event.fillAmount.toString()})...`);

    try {
      const intent = await program.account.intentAccount.fetch(event.intent);
      await executeSwap(
        program, provider, solverKeypair,
        event.intent, intent
      );
      log(`[${intentKey.slice(0, 8)}] ✅ Swap executed successfully`);
    } catch (e: any) {
      log(`[${intentKey.slice(0, 8)}] execute_swap failed:`, e.message ?? e);
    } finally {
      myBids.delete(intentKey);
    }
  });

  log("Listening for events...");

  // Keep process alive
  await new Promise(() => {});
}

// ── Helpers ────────────────────────────────────────────────────────────────────

async function submitBid(
  program: Program<SealedBidAuction>,
  _provider: anchor.AnchorProvider,
  solver: anchor.web3.Keypair,
  mxePublicKey: Uint8Array,
  intentPDA: PublicKey,
  fillAmount: bigint,
): Promise<number> {
  // Fetch current bid count to determine our index
  const intent = await program.account.intentAccount.fetch(intentPDA);
  const bidIndex = intent.bidCount;

  const { lo: solverLo, hi: solverHi } = splitPubkeyToU128s(solver.publicKey.toBytes());

  // Ephemeral X25519 keypair for this bid's ECDH
  const solverPrivKey = x25519.utils.randomSecretKey();
  const solverPubKey  = x25519.getPublicKey(solverPrivKey);
  const sharedSecret  = x25519.getSharedSecret(solverPrivKey, mxePublicKey);
  const cipher        = new RescueCipher(sharedSecret);
  const nonce         = randomBytes(16);

  // Encrypt [solver_pubkey_lo, solver_pubkey_hi, fill_amount] under shared secret
  const ciphertext = cipher.encrypt([solverLo, solverHi, fillAmount], nonce);

  const bidPDA = deriveBidPDA(program.programId, intentPDA, bidIndex);

  await program.methods
    .submitBid(
      Array.from(ciphertext[0]),  // enc_solver_lo
      Array.from(ciphertext[1]),  // enc_solver_hi
      Array.from(ciphertext[2]),  // enc_fill_amount
      Array.from(solverPubKey),
      new BN(deserializeLE(nonce).toString())
    )
    .accountsPartial({
      solver: solver.publicKey,
      intent: intentPDA,
      bid:    bidPDA,
    })
    .signers([solver])
    .rpc({ commitment: "confirmed" });

  return bidIndex;
}

async function triggerDetermineWinner(
  program: Program<SealedBidAuction>,
  _provider: anchor.AnchorProvider,
  caller: anchor.web3.Keypair,
  arciumEnv: ReturnType<typeof getArciumEnv>,
  clusterAccount: PublicKey,
  intentPDA: PublicKey,
  bidCount: number,
) {
  const bidPDAs: PublicKey[] = [];
  for (let i = 0; i < bidCount; i++) {
    bidPDAs.push(deriveBidPDA(program.programId, intentPDA, i));
  }

  const compOffset = new BN(randomBytes(8), "hex");

  await program.methods
    .determineWinner(compOffset)
    .accountsPartial({
      caller:             caller.publicKey,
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
    .signers([caller])
    .rpc({ skipPreflight: true, commitment: "confirmed" });
}

async function executeSwap(
  program: Program<SealedBidAuction>,
  provider: anchor.AnchorProvider,
  solver: anchor.web3.Keypair,
  intentPDA: PublicKey,
  intent: Awaited<ReturnType<typeof program.account.intentAccount.fetch>>,
) {
  const [vaultPDA] = PublicKey.findProgramAddressSync(
    [Buffer.from("vault"), intentPDA.toBuffer()],
    program.programId
  );

  const tokenInMint  = intent.tokenInMint;
  const tokenOutMint = intent.tokenOutMint;
  const userKey      = intent.user;

  // Ensure solver has ATAs for both tokens
  await getOrCreateAssociatedTokenAccount(
    provider.connection, solver, tokenInMint, solver.publicKey
  );

  const solverTokenIn  = getAssociatedTokenAddressSync(tokenInMint, solver.publicKey);
  const solverTokenOut = getAssociatedTokenAddressSync(tokenOutMint, solver.publicKey);
  const userTokenOut   = getAssociatedTokenAddressSync(tokenOutMint, userKey);

  await program.methods
    .executeSwap()
    .accountsPartial({
      winner:                 solver.publicKey,
      intent:                 intentPDA,
      user:                   userKey,
      tokenInMint,
      tokenOutMint,
      vault:                  vaultPDA,
      winnerTokenIn:          solverTokenIn,
      winnerTokenOut:         solverTokenOut,
      userTokenOut,
      tokenProgram:           TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
    })
    .signers([solver])
    .rpc({ skipPreflight: true, commitment: "confirmed" });
}

function deriveBidPDA(programId: PublicKey, intentPDA: PublicKey, bidIndex: number): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("bid"), intentPDA.toBuffer(), Buffer.from([bidIndex])],
    programId
  )[0];
}

main().catch((err) => {
  console.error("Fatal solver error:", err);
  process.exit(1);
});
