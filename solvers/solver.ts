// Solver bot: event-driven — bids on new intents, races to trigger MPC, executes swap if it wins.
// Run: ANCHOR_WALLET=~/.config/solana/id.json ANCHOR_PROVIDER_URL=https://api.devnet.solana.com npx ts-node solvers/solver.ts

import * as anchor from "@coral-xyz/anchor";
import { Program, BN } from "@coral-xyz/anchor";
import { PublicKey, Connection, SystemProgram, SendTransactionError } from "@solana/web3.js";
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
import { SealedBidAuction } from "../intents/target/types/sealed_bid_auction";
// All addresses live in config/addresses.ts — edit there, not here.
import { PROGRAM_ID, RPC_URL, DEVNET_MINTS } from "../config/addresses";

// ─── Token price + decimals registry ─────────────────────────────────────────
// The solver must know each token's USD price and decimals to compute the correct
// fill amount. Without this, cross-decimal pairs (SOL 9dec ↔ USDC 6dec) produce
// wildly wrong bids (e.g. 999 USDC for 1 SOL instead of ~158 USDC).

const WSOL_MINT = "So11111111111111111111111111111111111111112";

interface MintInfo { decimals: number; priceUsd: number }

// Known mints — test stablecoins hardcoded at $1, SOL price fetched live
const DUSDC_MINT = "4oG4sjmopf5MzvTHLE8rpVJ2uyczxfsw2K84SUTpNDx7";
const DUSDT_MINT = "DXQwBNGgyQ2BzGWxEriJPVmXYFQBsQbXvfvfSNTaJkL6";

const MINT_INFO: Record<string, MintInfo> = {
  [WSOL_MINT]:              { decimals: 9, priceUsd: 158 }, // priceUsd updated by fetchSolPrice()
  [DEVNET_MINTS.TUSDC_A]:   { decimals: 6, priceUsd: 1 },
  [DEVNET_MINTS.TUSDC_B]:   { decimals: 6, priceUsd: 1 },
  [DUSDC_MINT]:             { decimals: 6, priceUsd: 1 },
  [DUSDT_MINT]:             { decimals: 6, priceUsd: 1 },
};

async function fetchSolPrice(): Promise<void> {
  // Try Jupiter first, fall back to CoinGecko
  const sources = [
    () => fetch(`https://lite-api.jup.ag/price/v2?ids=${WSOL_MINT}`).then(async r => {
      const text = await r.text();
      const json = JSON.parse(text);
      return parseFloat(json?.data?.[WSOL_MINT]?.price ?? "0");
    }),
    () => fetch("https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd").then(async r => {
      const json = await r.json() as any;
      return parseFloat(json?.solana?.usd ?? "0");
    }),
  ];

  for (const source of sources) {
    try {
      const price = await source();
      if (price > 0) {
        MINT_INFO[WSOL_MINT].priceUsd = price;
        log(`SOL price updated: $${price.toFixed(2)}`);
        return;
      }
    } catch { /* try next source */ }
  }
  log(`SOL price fetch failed from all sources, using last known $${MINT_INFO[WSOL_MINT].priceUsd.toFixed(2)}`);
}

/**
 * Compute how many tokenOut raw units the solver should offer for amountIn tokenIn.
 * Accounts for different decimals AND different USD prices between the two tokens.
 */
function computeFillAmount(
  amountInRaw:    bigint,
  tokenInMint:    string,
  tokenOutMint:   string,
  fillRatePct:    number,
): bigint {
  const inInfo  = MINT_INFO[tokenInMint]  ?? { decimals: 6, priceUsd: 1 };
  const outInfo = MINT_INFO[tokenOutMint] ?? { decimals: 6, priceUsd: 1 };

  // Convert raw → human → price-adjust → human out → raw out
  const amountInHuman  = Number(amountInRaw) / Math.pow(10, inInfo.decimals);
  const fillHuman      = amountInHuman * (inInfo.priceUsd / outInfo.priceUsd) * (fillRatePct / 100);
  const fillRaw        = Math.floor(fillHuman * Math.pow(10, outInfo.decimals));
  return BigInt(fillRaw);
}

// ─── Solver configuration ─────────────────────────────────────────────────────
//
//  SOLVER_FILL_PCT (env var, default 99)
//    How much token_out the solver offers per token_in, as an integer percentage.
//    99  → solver offers 99% of amountIn (keeps 1% as margin)
//    95  → solver offers 95% (5% margin)
//    90  → solver offers 90% (10% margin)
//
//  ⚠️  This MUST exceed the user's min_fill percentage, or no winner is picked.
//     Example: user sends 10 tUSDC-A with min_fill=9.9
//       SOLVER_FILL_PCT=90 → bot bids 9.0 → 9.0 < 9.9 → NO WINNER
//       SOLVER_FILL_PCT=99 → bot bids 9.9 → 9.9 >= 9.9 → BOT WINS ✓
//
//  Run with custom rate:
//    SOLVER_FILL_PCT=95 ANCHOR_WALLET=~/.config/solana/id.json npx ts-node solver.ts
//
const SOLVER_FILL_RATE_PCT: number = (() => {
  const raw = parseFloat(process.env.SOLVER_FILL_PCT ?? "99");
  if (isNaN(raw) || raw <= 0 || raw > 100) {
    console.warn(`[solver] Invalid SOLVER_FILL_PCT="${process.env.SOLVER_FILL_PCT}", defaulting to 99`);
    return 99;
  }
  // Round to 3 decimal places to avoid float noise (99.991 stays 99.991, not 99.99100000001)
  return Math.round(raw * 1000) / 1000;
})();

// if no event received in this many ms, reconnect listeners
const SILENCE_TIMEOUT_MS = 60 * 1000; // 1 minute — detect dead WebSocket faster
const POLL_INTERVAL_MS   = 20 * 1000; // 20s — fallback poll for missed events

// On-chain byte size of an IntentAccount after adding recipient field (+32 bytes for Pubkey).
// Old accounts (585 bytes, pre-recipient) cannot be decoded with the new IDL.
const INTENT_ACCOUNT_SIZE = 617;

function log(...args: unknown[]) {
  console.log(new Date().toISOString(), "[solver]", ...args);
}

/**
 * Extracts the real error message from a SendTransactionError.
 *
 * @solana/web3.js ≥1.95 changed the SendTransactionError constructor signature to require
 * an `action` field. Anchor 0.32's .rpc() passes the OLD signature → `action` is `undefined`
 * → the message shows "Unknown action 'undefined'" instead of the real on-chain error.
 *
 * This helper unwraps the actual transaction logs / message.
 */
async function unwrapTxError(e: any, connection?: Connection): Promise<string> {
  if (e instanceof SendTransactionError) {
    // Try to get logs — may be pre-fetched or require a connection call
    let logs: string[] | undefined;
    try {
      logs = e.logs ?? (connection ? await e.getLogs(connection) : undefined);
    } catch { /* ignore */ }

    if (logs && logs.length > 0) {
      return `Transaction failed.\nLogs:\n${logs.join("\n")}`;
    }
    // Cast to any to access the private transactionMessage field
    return `SendTransactionError: ${(e as any).transactionMessage ?? e.message}`;
  }
  if (e instanceof Error) return e.message;
  // Plain object — e.g. Helius 429 returned as { code, message } not an Error instance
  if (typeof e === "object" && e !== null) return e.message ?? e.msg ?? JSON.stringify(e);
  return String(e);
}

// splits a 32-byte pubkey into two little-endian u128s for Arcium encryption
function splitPubkey(pubkey: Uint8Array): { lo: bigint; hi: bigint } {
  const buf = Buffer.from(pubkey);
  let lo = BigInt(0), hi = BigInt(0);
  for (let i = 0; i < 16; i++) lo |= BigInt(buf[i]) << BigInt(8 * i);
  for (let i = 0; i < 16; i++) hi |= BigInt(buf[i + 16]) << BigInt(8 * i);
  return { lo, hi };
}

// Solver-keyed bid PDA: one slot per (intent, solver) — eliminates bid_count race conditions.
function deriveBidPDA(programId: PublicKey, intentPDA: PublicKey, solver: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("bid"), intentPDA.toBuffer(), solver.toBuffer()],
    programId
  )[0];
}

// FIX #3: check solver actually holds enough token_out before bidding
async function hasSufficientBalance(
  connection: Connection,
  solverPubkey: PublicKey,
  tokenOutMint: PublicKey,
  fillAmount: bigint,
): Promise<boolean> {
  try {
    const ata = getAssociatedTokenAddressSync(tokenOutMint, solverPubkey);
    const info = await connection.getTokenAccountBalance(ata);
    return BigInt(info.value.amount) >= fillAmount;
  } catch {
    // ATA doesn't exist → zero balance
    return false;
  }
}

// FIX #2: on startup, find any open intents we haven't bid on yet and bid
async function backfillOpenIntents(
  program: Program<SealedBidAuction>,
  solver: anchor.web3.Keypair,
  mxePublicKey: Uint8Array,
  myBids: Set<string>,
) {
  const now = Math.floor(Date.now() / 1000);
  let all: Awaited<ReturnType<typeof program.account.intentAccount.all>>;
  try {
    // Filter by account size — old intents (pre-bidders field, 261 bytes) cannot be decoded
    // with the new IDL and will throw a buffer range error if included.
    all = await program.account.intentAccount.all([{ dataSize: INTENT_ACCOUNT_SIZE }]);
  } catch (e) {
    log("backfill: failed to fetch intents:", e);
    return;
  }

  log(`backfill: scanning ${all.length} intents...`);

  for (const { publicKey: intentPDA, account: intent } of all) {
    const intentKey = intentPDA.toBase58();

    // only bid on intents still open and within bidding window
    if (!("open" in intent.status)) continue;
    if (now >= intent.endTime.toNumber()) continue;

    // Solver-keyed PDA: check if our bid account already exists on-chain.
    const bidPDA = deriveBidPDA(program.programId, intentPDA, solver.publicKey);
    const bidInfo = await program.provider.connection.getAccountInfo(bidPDA);
    if (bidInfo) {
      myBids.add(intentKey);
      log(`backfill: [${intentKey.slice(0, 8)}] already bid`);
      continue;
    }

    const tokenInMintStr  = intent.tokenInMint.toBase58();
    const tokenOutMintStr = intent.tokenOutMint.toBase58();
    const fillAmount = computeFillAmount(BigInt(intent.amountIn.toString()), tokenInMintStr, tokenOutMintStr, SOLVER_FILL_RATE_PCT);
    if (fillAmount === BigInt(0)) continue;

    const outInfo   = MINT_INFO[tokenOutMintStr] ?? { decimals: 6, priceUsd: 1 };
    const fillHuman = (Number(fillAmount) / 10 ** outInfo.decimals).toFixed(4);

    if (!(await hasSufficientBalance(program.provider.connection, solver.publicKey, intent.tokenOutMint, fillAmount))) {
      log(`backfill: [${intentKey.slice(0, 8)}] ⚠ skipping — solver needs ${fillHuman} ${tokenOutMintStr.slice(0, 8)}… (token_out) in PUBLIC wallet`);
      log(`backfill:    → Get test tokens: https://faucet.umbraprivacy.com/ — keep in PUBLIC wallet (do NOT shield)`);
      continue;
    }

    log(`backfill: [${intentKey.slice(0, 8)}] bidding ${fillHuman} token_out (${SOLVER_FILL_RATE_PCT}% of amountIn)...`);
    try {
      await submitBid(program, solver, mxePublicKey, intentPDA, fillAmount);
      myBids.add(intentKey);
      log(`backfill: [${intentKey.slice(0, 8)}] ✓ bid submitted`);
    } catch (e: any) {
      const msg = await unwrapTxError(e, program.provider.connection);
      log(`backfill: [${intentKey.slice(0, 8)}] bid failed:\n${msg}`);
    }
  }
}

async function main() {
  anchor.setProvider(anchor.AnchorProvider.env());
  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program  = anchor.workspace.SealedBidAuction as Program<SealedBidAuction>;

  // FIX #1: read keypair from ANCHOR_WALLET — no separate SOLVER_WALLET needed
  const walletPath = process.env.ANCHOR_WALLET ?? `${os.homedir()}/.config/solana/id.json`;
  const solver = anchor.web3.Keypair.fromSecretKey(
    new Uint8Array(JSON.parse(fs.readFileSync(walletPath).toString()))
  );

  const arciumEnv     = getArciumEnv();
  const clusterAccount = getClusterAccAddress(arciumEnv.arciumClusterOffset);

  const mxePublicKeyOrNull = await getMXEPublicKey(provider, program.programId);
  if (!mxePublicKeyOrNull) throw new Error("could not fetch MXE public key");
  const mxePublicKey: Uint8Array = mxePublicKeyOrNull; // non-null, captured safely in closures

  // Fetch live SOL price immediately, then refresh every 60s
  await fetchSolPrice();
  setInterval(fetchSolPrice, 60_000);

  log("Started. Pubkey:", solver.publicKey.toBase58());
  log(`Fill rate: ${SOLVER_FILL_RATE_PCT}%  (set SOLVER_FILL_PCT env var to change)`);
  log(`  → For a 10-token intent: bot bids ${(10 * SOLVER_FILL_RATE_PCT / 100).toFixed(4)} tokens`);
  log(`  → User's min_fill must be < bot's bid, or no winner will be picked`);

  // intent keys where we have submitted a bid (solver-keyed PDAs — no index needed)
  const myBids   = new Set<string>();
  // intents where we've already queued determine_winner
  const inFlight = new Set<string>();

  // FIX #2: bid on any intents already open before we started
  await backfillOpenIntents(program, solver, mxePublicKey, myBids);

  // FIX #6: track last event time to detect dead WebSocket
  let lastEventTime = Date.now();
  let listenerIds: number[] = [];

  function registerListeners() {
    // clean up old listeners if reconnecting
    for (const id of listenerIds) {
      program.removeEventListener(id).catch(() => {});
    }
    listenerIds = [];

    type Event = anchor.IdlEvents<(typeof program)["idl"]>;

    // new intent seen → compute fill amount and submit an encrypted bid
    const id1 = program.addEventListener("intentCreatedEvent", async (ev: Event["intentCreatedEvent"]) => {
      lastEventTime = Date.now();
      const intentKey = ev.intent.toBase58();

      let tokenOutMint: PublicKey;
      let tokenInMintStr: string;
      let tokenOutMintStr: string;
      try {
        const intentAcct = await program.account.intentAccount.fetch(ev.intent);
        tokenOutMint    = intentAcct.tokenOutMint;
        tokenInMintStr  = intentAcct.tokenInMint.toBase58();
        tokenOutMintStr = intentAcct.tokenOutMint.toBase58();
      } catch {
        log(`[${intentKey.slice(0, 8)}] could not fetch intent, skipping`);
        return;
      }

      // Price-aware fill: accounts for decimal difference AND USD price ratio
      const fillAmount = computeFillAmount(BigInt(ev.amountIn.toString()), tokenInMintStr, tokenOutMintStr, SOLVER_FILL_RATE_PCT);
      if (fillAmount === BigInt(0)) return;

      const inInfo  = MINT_INFO[tokenInMintStr]  ?? { decimals: 6, priceUsd: 1 };
      const outInfo = MINT_INFO[tokenOutMintStr] ?? { decimals: 6, priceUsd: 1 };
      const amtInHuman = (Number(ev.amountIn.toString()) / 10 ** inInfo.decimals).toFixed(4);
      const fillHuman  = (Number(fillAmount) / 10 ** outInfo.decimals).toFixed(4);

      log(`[${intentKey.slice(0, 8)}] NEW INTENT → amountIn=${amtInHuman}  bidding=${fillHuman} (${SOLVER_FILL_RATE_PCT}%)`);

      if (!(await hasSufficientBalance(provider.connection, solver.publicKey, tokenOutMint!, fillAmount))) {
        log(`[${intentKey.slice(0, 8)}] ⚠ skipping — solver needs ${fillHuman} ${tokenOutMintStr.slice(0, 8)}… (token_out) in PUBLIC wallet`);
        log(`[${intentKey.slice(0, 8)}]    → Get tokens: https://faucet.umbraprivacy.com/ — keep in PUBLIC wallet (do NOT shield)`);
        return;
      }
      try {
        await submitBid(program, solver, mxePublicKey, ev.intent, fillAmount);
        myBids.add(intentKey);
        log(`[${intentKey.slice(0, 8)}] ✓ bid submitted`);
      } catch (e: any) {
        const msg = await unwrapTxError(e, provider.connection);
        log(`[${intentKey.slice(0, 8)}] bid failed:\n${msg}`);
      }
    });

    // bidding closed → race to call determine_winner (only if we bid on this intent)
    const id2 = program.addEventListener("biddingClosedEvent", async (ev: Event["biddingClosedEvent"]) => {
      lastEventTime = Date.now();
      const intentKey = ev.intent.toBase58();
      if (!myBids.has(intentKey) || inFlight.has(intentKey)) return;

      inFlight.add(intentKey);
      log(`[${intentKey.slice(0, 8)}] bidding closed, racing for MPC...`);

      try {
        await triggerDetermineWinner(program, solver, arciumEnv, clusterAccount, ev.intent, ev.bidCount);
        log(`[${intentKey.slice(0, 8)}] determine_winner queued`);
      } catch (e: any) {
        inFlight.delete(intentKey);
        const msg = await unwrapTxError(e, provider.connection);
        // Suppress expected race-loss errors:
        // - AlreadyDetermining: another solver queued MPC first (normal)
        // - BiddingNotClosed: called too early (timing edge case)
        // - Unknown action 'undefined': Anchor/web3.js mismatch masking AlreadyDetermining
        const isRaceLoss =
          msg.includes("BiddingNotClosed") ||
          msg.includes("AlreadyDetermining") ||
          msg.includes("Unknown action 'undefined'");
        if (!isRaceLoss) {
          log(`[${intentKey.slice(0, 8)}] determine_winner failed:\n${msg}`);
        } else {
          log(`[${intentKey.slice(0, 8)}] determine_winner race lost (another solver was faster)`);
        }
      }
    });

    // MPC result in → execute swap if we won
    const id3 = program.addEventListener("winnerRevealedEvent", async (ev: Event["winnerRevealedEvent"]) => {
      lastEventTime = Date.now();
      const intentKey = ev.intent.toBase58();
      inFlight.delete(intentKey);
      myBids.delete(intentKey);

      const winningBidIndex: number = (ev as any).winningBidIndex;
      const fillAmount: number      = (ev as any).fillAmount;

      if (winningBidIndex === 255) {
        log(`[${intentKey.slice(0, 8)}] no winner (min_fill not met)`);
        return;
      }

      // Fetch intent to read intent.bidders[winningBidIndex] and verify we won.
      // Solver-keyed PDAs: no bid index stored locally — winner identity lives on-chain.
      let intent: Awaited<ReturnType<typeof program.account.intentAccount.fetch>>;
      try {
        intent = await program.account.intentAccount.fetch(ev.intent);
      } catch (e: any) {
        log(`[${intentKey.slice(0, 8)}] could not fetch intent after MPC:`, e);
        return;
      }

      const bidders: PublicKey[] = (intent as any).bidders ?? [];
      const winner = bidders[winningBidIndex];
      if (!winner || !winner.equals(solver.publicKey)) {
        log(`[${intentKey.slice(0, 8)}] did not win (winner index ${winningBidIndex} → ${winner?.toBase58().slice(0, 8) ?? "unknown"})`);
        return;
      }

      log(`[${intentKey.slice(0, 8)}] 🏆 won! executing swap (fill=${fillAmount})...`);
      try {
        await executeSwap(program, provider, solver, ev.intent, intent);
        log(`[${intentKey.slice(0, 8)}] ✅ swap executed`);
      } catch (e: any) {
        const msg = await unwrapTxError(e, provider.connection);
        log(`[${intentKey.slice(0, 8)}] execute_swap failed:\n${msg}`);
      }
    });

    listenerIds = [id1, id2, id3];
    log("Event listeners registered");
  }

  registerListeners();

  // Watchdog — detect dead WebSocket faster (1 min instead of 3 min)
  const watchdog = setInterval(() => {
    const silentFor = Date.now() - lastEventTime;
    if (silentFor > SILENCE_TIMEOUT_MS) {
      log(`No events for ${Math.round(silentFor / 1000)}s — reconnecting listeners...`);
      lastEventTime = Date.now();
      registerListeners();
      backfillOpenIntents(program, solver, mxePublicKey, myBids).catch(e =>
        log("backfill after reconnect failed:", e)
      );
    }
  }, 15_000);

  // Independent polling loop — safety net so missed events don't mean missed intents.
  // WebSocket is the fast path (sub-second), polling is the fallback (20s worst case).
  // This guarantees the solver catches intents even if the WebSocket silently drops
  // between the 1-minute watchdog checks.
  const poller = setInterval(() => {
    backfillOpenIntents(program, solver, mxePublicKey, myBids).catch(e =>
      log("poll backfill failed:", e)
    );
  }, POLL_INTERVAL_MS);

  // graceful shutdown
  process.on("SIGINT", async () => {
    log("Shutting down...");
    clearInterval(watchdog);
    clearInterval(poller);
    for (const id of listenerIds) {
      await program.removeEventListener(id).catch(() => {});
    }
    process.exit(0);
  });

  log("Listening for events...");
  await new Promise(() => {}); // keep alive
}

async function submitBid(
  program: Program<SealedBidAuction>,
  solver: anchor.web3.Keypair,
  mxePublicKey: Uint8Array,
  intentPDA: PublicKey,
  fillAmount: bigint,
): Promise<void> {
  const { lo, hi } = splitPubkey(solver.publicKey.toBytes());

  const privKey    = x25519.utils.randomSecretKey();
  const pubKey     = x25519.getPublicKey(privKey);
  const shared     = x25519.getSharedSecret(privKey, mxePublicKey);
  const cipher     = new RescueCipher(shared);
  const nonce      = randomBytes(16);
  const ciphertext = cipher.encrypt([lo, hi, fillAmount], nonce);

  // Solver-keyed PDA: derived from solver pubkey — no bid_count fetch needed, no race condition.
  const bidPDA = deriveBidPDA(program.programId, intentPDA, solver.publicKey);

  await program.methods
    .submitBid(
      Array.from(ciphertext[0]),
      Array.from(ciphertext[1]),
      Array.from(ciphertext[2]),
      Array.from(pubKey),
      new BN(deserializeLE(nonce).toString()),
    )
    .accountsPartial({
      solver: solver.publicKey,
      intent: intentPDA,
      bid:    bidPDA,
    } as any)
    .signers([solver])
    .rpc({ commitment: "confirmed", preflightCommitment: "processed" });
}

async function triggerDetermineWinner(
  program: Program<SealedBidAuction>,
  caller: anchor.web3.Keypair,
  arciumEnv: ReturnType<typeof getArciumEnv>,
  clusterAccount: PublicKey,
  intentPDA: PublicKey,
  bidCount: number,
) {
  // Fetch intent to get the ordered bidders list — bid PDAs are (intent, solver_pubkey).
  const intent = await program.account.intentAccount.fetch(intentPDA);
  const bidders: PublicKey[] = (intent as any).bidders ?? [];
  const bidPDAs = bidders.map(bidder => deriveBidPDA(program.programId, intentPDA, bidder));
  const compOffset = new BN(randomBytes(8));

  const [signPdaAccount] = PublicKey.findProgramAddressSync(
    [Buffer.from("ArciumSignerAccount")],
    program.programId
  );

  await program.methods
    .determineWinner(compOffset)
    .accountsPartial({
      caller:             caller.publicKey,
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
    .signers([caller])
    .rpc({ commitment: "confirmed", preflightCommitment: "processed" });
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
  // Solver-keyed bid PDA — derived from our pubkey, not the winning bid index.
  const bidPDA = deriveBidPDA(program.programId, intentPDA, solver.publicKey);

  // recipient = where token_out lands (main wallet for normal swap, Umbra address for private)
  const recipient = (intent as any).recipient as PublicKey ?? intent.user;

  // Ensure solver's ATAs exist
  await getOrCreateAssociatedTokenAccount(provider.connection, solver, intent.tokenInMint,  solver.publicKey);
  await getOrCreateAssociatedTokenAccount(provider.connection, solver, intent.tokenOutMint, solver.publicKey);
  // Pre-create the recipient's token_out ATA — the Rust program no longer uses init_if_needed
  // (it caused a BPF stack overflow). Solver pays for creation if the ATA doesn't exist.
  await getOrCreateAssociatedTokenAccount(provider.connection, solver, intent.tokenOutMint, recipient);

  await program.methods
    .executeSwap()
    .accountsPartial({
      winner:                 solver.publicKey,
      intent:                 intentPDA,
      bid:                    bidPDA,
      user:                   intent.user,
      recipient:              recipient,
      tokenInMint:            intent.tokenInMint,
      tokenOutMint:           intent.tokenOutMint,
      vault:                  vaultPDA,
      winnerTokenIn:          getAssociatedTokenAddressSync(intent.tokenInMint,  solver.publicKey),
      winnerTokenOut:         getAssociatedTokenAddressSync(intent.tokenOutMint, solver.publicKey),
      userTokenOut:           getAssociatedTokenAddressSync(intent.tokenOutMint, recipient),
      tokenProgram:           TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram:          SystemProgram.programId,
    } as any)
    .signers([solver])
    // Do NOT use skipPreflight here — preflight simulation surfaces the real on-chain error.
    // With skipPreflight:true, Anchor wraps ConfirmError using the old SendTransactionError API,
    // which is incompatible with @solana/web3.js ≥1.95, producing "Unknown action 'undefined'".
    // preflightCommitment:"processed" avoids "Blockhash not found" on devnet where
    // the "confirmed" slot lags and may not recognise a freshly-fetched blockhash.
    .rpc({ commitment: "confirmed", preflightCommitment: "processed" });
}

main().catch(err => { console.error("solver fatal:", err); process.exit(1); });
