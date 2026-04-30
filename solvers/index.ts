// Keeper bot: polls all intents and handles close_bidding, determine_winner, refund_user.
// Run: ANCHOR_WALLET=~/.config/solana/id.json ANCHOR_PROVIDER_URL=https://api.devnet.solana.com npx ts-node solvers/index.ts

import * as anchor from "@coral-xyz/anchor";
import { Program, BN } from "@coral-xyz/anchor";
import { PublicKey, SendTransactionError } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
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
import { SealedBidAuction } from "../intents/target/types/sealed_bid_auction";

const POLL_INTERVAL_MS = 10_000;

// On-chain byte size of an IntentAccount with the bidders field (discriminator included).
// Old accounts from before the solver-keyed PDA refactor are 261 bytes and cannot be
// decoded with the new IDL — filter them out by size so .all() never throws.
const INTENT_ACCOUNT_SIZE = 585;

function log(...args: unknown[]) {
  console.log(new Date().toISOString(), "[keeper]", ...args);
}

/**
 * Extracts the real error from a SendTransactionError.
 * Anchor 0.32 + @solana/web3.js ≥1.95 version mismatch causes
 * "Unknown action 'undefined'" to mask the real on-chain failure.
 */
async function unwrapTxError(e: any, connection?: any): Promise<string> {
  if (e instanceof SendTransactionError) {
    let logs: string[] | undefined;
    try { logs = e.logs ?? (connection ? await e.getLogs(connection) : undefined); } catch { }
    if (logs && logs.length > 0) return `Transaction failed.\nLogs:\n${logs.join("\n")}`;
    return `SendTransactionError: ${(e as any).transactionMessage ?? e.message}`;
  }
  return e?.message ?? String(e);
}

async function main() {
  // FIX #1: read keypair from ANCHOR_WALLET — no separate KEEPER_WALLET needed
  const walletPath = process.env.ANCHOR_WALLET ?? `${os.homedir()}/.config/solana/id.json`;
  const keeper = anchor.web3.Keypair.fromSecretKey(
    new Uint8Array(JSON.parse(fs.readFileSync(walletPath).toString()))
  );

  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program  = anchor.workspace.SealedBidAuction as Program<SealedBidAuction>;

  const arciumEnv      = getArciumEnv();
  const clusterAccount = getClusterAccAddress(arciumEnv.arciumClusterOffset);

  log("Started. Pubkey:", keeper.publicKey.toBase58());

  // tracks in-flight MPC computations so we don't double-trigger
  const inFlight = new Set<string>();

  // graceful shutdown
  let running = true;
  process.on("SIGINT", () => {
    log("Shutting down...");
    running = false;
    setTimeout(() => process.exit(0), 1000);
  });

  while (running) {
    try {
      await tick(program, provider, arciumEnv, clusterAccount, keeper, inFlight);
    } catch (err) {
      log("tick error:", err);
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
  inFlight: Set<string>,
) {
  // Filter by account size — old intents (pre-bidders field, 261 bytes) cannot be decoded
  // with the new IDL and will throw a buffer range error. Skip them silently.
  const intents = await program.account.intentAccount.all([{ dataSize: INTENT_ACCOUNT_SIZE }]);
  const now = Math.floor(Date.now() / 1000);

  // FIX: log how many intents found so you can confirm keeper is scanning
  const open        = intents.filter(i => "open"          in i.account.status).length;
  const closed      = intents.filter(i => "biddingClosed" in i.account.status).length;
  const determining = intents.filter(i => "determining"   in i.account.status).length;
  log(`scanning ${intents.length} intents — open:${open} closed:${closed} determining:${determining}`);

  for (const { publicKey: intentPDA, account: intent } of intents) {
    const key = intentPDA.toBase58();

    // ── close bidding once end_time has passed ────────────────────────────────
    if ("open" in intent.status && now >= intent.endTime.toNumber()) {
      log(`[${key.slice(0, 8)}] closing bidding (${intent.bidCount} bids)...`);
      try {
        await program.methods
          .closeBidding()
          .accountsPartial({ intent: intentPDA })
          .rpc({ commitment: "confirmed", preflightCommitment: "processed" });
        log(`[${key.slice(0, 8)}] ✓ bidding closed`);
      } catch (e: any) {
        const msg = await unwrapTxError(e, provider.connection);
        if (!msg.includes("IntentNotOpen")) {
          log(`[${key.slice(0, 8)}] close_bidding failed:\n${msg}`);
        }
      }
      continue;
    }

    // ── trigger MPC once bidding is closed ────────────────────────────────────
    if ("biddingClosed" in intent.status) {
      if (inFlight.has(key)) {
        log(`[${key.slice(0, 8)}] MPC already in-flight, waiting...`);
        continue;
      }

      // FIX: skip if zero bids — program handles this but saves a tx fee
      if (intent.bidCount === 0) {
        log(`[${key.slice(0, 8)}] no bids — skipping MPC, will refund`);
        // force to failed: call determine_winner which instantly sets Failed for 0 bids
      }

      log(`[${key.slice(0, 8)}] queuing MPC (${intent.bidCount} bids)...`);

      // Solver-keyed PDAs: derive each bid PDA from the solver pubkey stored in intent.bidders.
      const bidders: PublicKey[] = (intent as any).bidders ?? [];
      const bidPDAs = bidders.map(bidder =>
        PublicKey.findProgramAddressSync(
          [Buffer.from("bid"), intentPDA.toBuffer(), bidder.toBuffer()],
          program.programId
        )[0]
      );

      const compOffset = new BN(randomBytes(8));
      const [signPdaAccount] = PublicKey.findProgramAddressSync(
        [Buffer.from("ArciumSignerAccount")],
        program.programId
      );

      try {
        await program.methods
          .determineWinner(compOffset)
          .accountsPartial({
            caller:             keeper.publicKey,
            intent:             intentPDA,
            signPdaAccount,
            computationAccount: getComputationAccAddress(arciumEnv.arciumClusterOffset, compOffset),
            clusterAccount,
            mxeAccount:         getMXEAccAddress(program.programId),
            mempoolAccount:     getMempoolAccAddress(arciumEnv.arciumClusterOffset),
            executingPool:      getExecutingPoolAccAddress(arciumEnv.arciumClusterOffset),
            compDefAccount:     getCompDefAccAddress(
              program.programId,
              Buffer.from(getCompDefAccOffset("determine_winner")).readUInt32LE()
            ),
          } as any)
          .remainingAccounts(bidPDAs.map(pubkey => ({ pubkey, isWritable: false, isSigner: false })))
          .signers([keeper])
          .rpc({ commitment: "confirmed", preflightCommitment: "processed" });

        inFlight.add(key);
        log(`[${key.slice(0, 8)}] MPC queued, awaiting callback...`);

        awaitComputationFinalization(provider, compOffset, program.programId, "confirmed")
          .then(() => { inFlight.delete(key); log(`[${key.slice(0, 8)}] MPC finalized ✓`); })
          .catch((err) => { inFlight.delete(key); log(`[${key.slice(0, 8)}] MPC error:`, err); });

      } catch (e: any) {
        // another keeper or solver already triggered it — fine
        const msg = await unwrapTxError(e, provider.connection);
        if (!msg.includes("BiddingNotClosed") && !msg.includes("AlreadyDetermining")) {
          log(`[${key.slice(0, 8)}] determine_winner failed:\n${msg}`);
        }
      }
      continue;
    }

    // ── refund if failed or winner missed execution deadline ──────────────────
    const shouldRefund =
      "failed" in intent.status ||
      ("settled" in intent.status && now > intent.executionDeadline.toNumber());

    if (shouldRefund) {
      const [vaultPDA] = PublicKey.findProgramAddressSync(
        [Buffer.from("vault"), intentPDA.toBuffer()],
        program.programId
      );
      const userTokenIn = getAssociatedTokenAddressSync(intent.tokenInMint, intent.user);

      log(`[${key.slice(0, 8)}] refunding ${intent.amountIn} tokens → user ${intent.user.toBase58().slice(0, 8)}...`);
      try {
        await program.methods
          .refundUser()
          .accountsPartial({
            caller:                 keeper.publicKey,
            user:                   intent.user,
            intent:                 intentPDA,
            tokenInMint:            intent.tokenInMint,
            vault:                  vaultPDA,
            userTokenIn,
            tokenProgram:           TOKEN_PROGRAM_ID,
            associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          })
          .signers([keeper])
          .rpc({ commitment: "confirmed", preflightCommitment: "processed" });
        log(`[${key.slice(0, 8)}] ✓ refunded`);
      } catch (e: any) {
        const msg = await unwrapTxError(e, provider.connection);
        if (
          !msg.includes("NotRefundable") &&
          !msg.includes("VaultAlreadyDrained") &&
          // Pre-nonce intents: on-chain data is 8 bytes shorter than current struct.
          // Program can't deserialize them — permanently stuck, nothing we can do.
          !msg.includes("AccountDidNotDeserialize") &&
          !msg.includes("3003")
        ) {
          log(`[${key.slice(0, 8)}] refund_user failed:\n${msg}`);
        }
      }
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

main().catch(err => { console.error("keeper fatal:", err); process.exit(1); });
