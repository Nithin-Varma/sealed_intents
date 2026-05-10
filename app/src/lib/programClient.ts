/**
 * Frontend SDK for the sealed_bid_auction Anchor program.
 * Uses @coral-xyz/anchor + @solana/wallet-adapter-react from the browser.
 */

import { AnchorProvider, Program, BN, Idl } from "@coral-xyz/anchor";
import { Connection, PublicKey, SystemProgram, Keypair, Transaction, VersionedTransaction } from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountIdempotentInstruction,
  createSyncNativeInstruction,
} from "@solana/spl-token";
import type { AnchorWallet } from "@solana/wallet-adapter-react";

import IDL from "./idl.json";
import { encryptMinFill } from "./encrypt";
import { toBaseUnits, DevnetToken } from "./tokens";
import { PROGRAM_ID as PROGRAM_ID_STR } from "./addresses";

// ─── constants ────────────────────────────────────────────────────────────────

export const PROGRAM_ID = new PublicKey(PROGRAM_ID_STR);

// On-chain size of an IntentAccount after adding recipient field (+32 bytes for Pubkey).
// Old accounts (585 bytes) cannot be decoded with the new IDL — filter by size to skip them.
const INTENT_ACCOUNT_SIZE = 617;

const WINDOW_SECS: Record<string, number> = { "15s": 15, "30s": 30, "60s": 60 };

// ─── helpers ─────────────────────────────────────────────────────────────────

export function getProvider(connection: Connection, wallet: AnchorWallet): AnchorProvider {
  return new AnchorProvider(connection, wallet, { commitment: "confirmed" });
}

export function getProgram(provider: AnchorProvider) {
  return new Program(IDL as Idl, provider);
}

function deriveIntentPDA(user: PublicKey, nonce: bigint): PublicKey {
  // writeBigUInt64LE is Node.js-only — not in the browser Buffer polyfill.
  // Write the u64 as two u32 LE halves, which matches Rust's nonce.to_le_bytes().
  const nonceBuf = Buffer.alloc(8);
  nonceBuf.writeUInt32LE(Number(nonce & BigInt(0xffffffff)), 0); // low 32 bits
  nonceBuf.writeUInt32LE(Number(nonce >> BigInt(32)),        4); // high 32 bits
  return PublicKey.findProgramAddressSync(
    [Buffer.from("intent"), user.toBuffer(), nonceBuf],
    PROGRAM_ID
  )[0];
}

function deriveVaultPDA(intentPDA: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("vault"), intentPDA.toBuffer()],
    PROGRAM_ID
  )[0];
}

// ─── createIntent ─────────────────────────────────────────────────────────────

export interface CreateIntentParams {
  connection:    Connection;
  wallet:        AnchorWallet;
  fromToken:     DevnetToken;
  toToken:       DevnetToken;
  amountIn:      string;   // human amount e.g. "1.5"
  minFill:       string;   // human amount e.g. "230"
  windowKey:     string;   // "15s" | "30s" | "60s"
  recipient?:    PublicKey; // token_out destination — defaults to user's wallet
}

export interface CreateIntentResult {
  signature:  string;
  intentPDA:  string;
}

export async function createIntent(params: CreateIntentParams): Promise<CreateIntentResult> {
  const { connection, wallet, fromToken, toToken, amountIn, minFill, windowKey } = params;

  const provider   = getProvider(connection, wallet);
  const program    = getProgram(provider);
  const user       = wallet.publicKey;
  const recipient  = params.recipient ?? user;  // default: tokens go back to main wallet

  // ── amounts in base units ──
  const amountInBigInt  = toBaseUnits(amountIn, fromToken.decimals);
  const minFillBigInt   = toBaseUnits(minFill, toToken.decimals);
  const durationSecs    = WINDOW_SECS[windowKey] ?? 30;

  // Random nonce makes every intent's PDA unique — prevents stale bid account
  // collisions when the same user creates multiple intents over time.
  const intentNonce = BigInt(Math.floor(Math.random() * 2 ** 32));

  // ── encrypt min_fill (via API route — @arcium-hq/client runs server-side) ──
  const { userPubkey, minFillNonce, encMinFill } = await encryptMinFill(minFillBigInt);

  // ── PDAs ──
  const intentPDA   = deriveIntentPDA(user, intentNonce);
  const vaultPDA    = deriveVaultPDA(intentPDA);
  const userTokenIn = getAssociatedTokenAddressSync(fromToken.mint, user);

  // ── WSOL wrapping (SOL input only) ──────────────────────────────────────────
  // Native SOL must be wrapped into WSOL before it can be used as a token.
  // We bundle the wrap instructions as preInstructions so the user signs once.
  //   1. createATA (idempotent — no-op if already exists)
  //   2. transfer native SOL lamports into the WSOL ATA
  //   3. syncNative — tells the token program the new WSOL balance
  const wrapInstructions = fromToken.symbol === "SOL" ? [
    createAssociatedTokenAccountIdempotentInstruction(user, userTokenIn, user, fromToken.mint),
    SystemProgram.transfer({ fromPubkey: user, toPubkey: userTokenIn, lamports: amountInBigInt }),
    createSyncNativeInstruction(userTokenIn),
  ] : [];

  // ── send tx ──
  const signature = await program.methods
    .createIntent(
      new BN(intentNonce.toString()),   // nonce — makes PDA unique per swap
      new BN(amountInBigInt.toString()),
      new BN(durationSecs),
      recipient,                        // token_out destination (wallet or Umbra address)
      userPubkey,
      new BN(minFillNonce.toString()),
      encMinFill,
    )
    .accountsPartial({
      user,
      tokenInMint:            fromToken.mint,
      tokenOutMint:           toToken.mint,
      intent:                 intentPDA,
      vault:                  vaultPDA,
      userTokenIn,
      tokenProgram:           TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram:          SystemProgram.programId,
    } as any)
    .preInstructions(wrapInstructions)
    .rpc({ commitment: "confirmed" });

  return { signature, intentPDA: intentPDA.toBase58() };
}

// ─── createPrivateIntent ─────────────────────────────────────────────────────

/**
 * Creates an intent where the DERIVED signer (CEhkuMEQ...) is the user.
 * Tokens come from the derived address's ATA (already withdrawn from ETA).
 * Output is sent back to the derived address (recipient = derivedKeypair.publicKey).
 * No Phantom popup — the derived keypair signs silently.
 */
export interface CreatePrivateIntentParams {
  connection:     Connection;
  derivedKeypair: Keypair;
  fromToken:      DevnetToken;
  toToken:        DevnetToken;
  amountIn:       string;   // human amount e.g. "10"
  minFill:        string;   // human amount e.g. "9.5"
  windowKey:      string;   // "15s" | "30s" | "60s"
}

export async function createPrivateIntent(
  params: CreatePrivateIntentParams,
): Promise<CreateIntentResult> {
  // Wrap the derived Keypair as a silent AnchorWallet — no Phantom popup.
  // Only handles legacy Transactions (what Anchor sends); VersionedTransactions
  // are returned unsigned (would require extra handling, but Anchor uses legacy).
  const silentWallet: AnchorWallet = {
    publicKey: params.derivedKeypair.publicKey,
    signTransaction: async <T extends Transaction | VersionedTransaction>(tx: T): Promise<T> => {
      if (tx instanceof Transaction) tx.sign(params.derivedKeypair);
      return tx;
    },
    signAllTransactions: async <T extends Transaction | VersionedTransaction>(txs: T[]): Promise<T[]> => {
      txs.forEach(tx => { if (tx instanceof Transaction) tx.sign(params.derivedKeypair); });
      return txs;
    },
  };

  // createIntent with recipient = derived address so output stays private
  return createIntent({
    connection: params.connection,
    wallet:     silentWallet,
    fromToken:  params.fromToken,
    toToken:    params.toToken,
    amountIn:   params.amountIn,
    minFill:    params.minFill,
    windowKey:  params.windowKey,
    recipient:  params.derivedKeypair.publicKey,
  });
}

// ─── fetchUserIntents ─────────────────────────────────────────────────────────

export type IntentStatus =
  | "open" | "biddingClosed" | "determining" | "settled" | "executed" | "failed";

export interface OnChainIntent {
  pda:          string;
  amountIn:     bigint;
  endTime:      number;   // unix timestamp
  bidCount:     number;
  status:       IntentStatus;
  fillAmount:   bigint;
  tokenInMint:  string;
  tokenOutMint: string;
  executionDeadline: number;
  recipient:    string;   // token_out destination address
}

export async function fetchUserIntents(
  connection: Connection,
  wallet: AnchorWallet,
): Promise<OnChainIntent[]> {
  const provider = getProvider(connection, wallet);
  const program  = getProgram(provider);

  // filter by user pubkey + account size (skip pre-refactor accounts that can't be decoded)
  const accounts = await (program.account as any).intentAccount.all([
    { dataSize: INTENT_ACCOUNT_SIZE },
    {
      memcmp: {
        offset: 8 + 1,  // discriminator (8) + bump (1)
        bytes:  wallet.publicKey.toBase58(),
      },
    },
  ]);

  return accounts.map(({ publicKey, account }: any) => {
    const a = account as any;
    const statusKey = Object.keys(a.status)[0] as IntentStatus;
    return {
      pda:          publicKey.toBase58(),
      amountIn:     BigInt(a.amountIn.toString()),
      endTime:      a.endTime.toNumber(),
      bidCount:     a.bidCount,
      status:       statusKey,
      fillAmount:   BigInt(a.fillAmount.toString()),
      tokenInMint:  a.tokenInMint.toBase58(),
      tokenOutMint: a.tokenOutMint.toBase58(),
      executionDeadline: a.executionDeadline.toNumber(),
      recipient:         a.recipient.toBase58(),
    };
  });
}

// ─── getSuggestedFill ─────────────────────────────────────────────────────────

export interface FillSuggestion {
  suggestion:      string | null; // human amount e.g. "9.68", null if no data
  explanation:     string;
  dataPoints:      number;        // how many intents informed the answer
  confidence:      "high" | "medium" | "low" | "none";
  routeDataPoints: number;        // same-route data points specifically
}

/**
 * Fetches all executed intents, computes historical fill rates, then asks the
 * AI agent (/api/suggest-fill) to recommend a min fill amount for this swap.
 *
 * Rate = fill_amount / amount_in — a dimensionless ratio that works across
 * different token pairs, so global history is always useful as a fallback.
 */
export async function getSuggestedFill(
  connection:     Connection,
  tokenInMint:    string,
  tokenOutMint:   string,
  tokenInSymbol:  string,
  tokenOutSymbol: string,
  amountIn:       string,   // human-readable, e.g. "10"
): Promise<FillSuggestion> {
  // Fetch all intent accounts filtered by size (skips pre-refactor legacy accounts)
  const provider = new AnchorProvider(
    connection,
    { publicKey: PublicKey.default, signTransaction: async tx => tx, signAllTransactions: async txs => txs },
    { commitment: "confirmed" }
  );
  const program  = getProgram(provider);
  const accounts = await (program.account as any).intentAccount.all([{ dataSize: INTENT_ACCOUNT_SIZE }]);

  const routeRates:  number[] = [];
  const globalRates: number[] = [];

  for (const { account: a } of accounts) {
    // Only use executed intents — these have a real fill_amount revealed by MPC
    if (Object.keys(a.status)[0] !== "executed") continue;

    const amtIn  = Number(BigInt(a.amountIn.toString()));
    const fillAmt = Number(BigInt(a.fillAmount.toString()));
    if (amtIn === 0 || fillAmt === 0) continue;

    const rate = fillAmt / amtIn;
    if (rate <= 0 || rate > 1.5) continue; // sanity guard

    globalRates.push(rate);
    if (a.tokenInMint.toBase58() === tokenInMint && a.tokenOutMint.toBase58() === tokenOutMint) {
      routeRates.push(rate);
    }
  }

  const res = await fetch("/api/suggest-fill", {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify({ tokenInSymbol, tokenOutSymbol, amountIn, routeRates, globalRates }),
  });

  if (!res.ok) {
    return { suggestion: null, explanation: "Analysis unavailable", dataPoints: 0, confidence: "none", routeDataPoints: 0 };
  }
  return res.json() as Promise<FillSuggestion>;
}

// ─── fetchAllIntents (for live feed) ─────────────────────────────────────────

export async function fetchAllIntents(connection: Connection): Promise<OnChainIntent[]> {
  // Anonymous read — no wallet needed
  const provider = new AnchorProvider(
    connection,
    // dummy wallet — read-only, never signs
    {
      publicKey:  PublicKey.default,
      signTransaction:     async (tx) => tx,
      signAllTransactions: async (txs) => txs,
    },
    { commitment: "confirmed" }
  );
  const program = getProgram(provider);

  const accounts = await (program.account as any).intentAccount.all([{ dataSize: INTENT_ACCOUNT_SIZE }]);

  return accounts.map(({ publicKey, account }: any) => {
    const a = account as any;
    const statusKey = Object.keys(a.status)[0] as IntentStatus;
    return {
      pda:          publicKey.toBase58(),
      amountIn:     BigInt(a.amountIn.toString()),
      endTime:      a.endTime.toNumber(),
      bidCount:     a.bidCount,
      status:       statusKey,
      fillAmount:   BigInt(a.fillAmount.toString()),
      tokenInMint:  a.tokenInMint.toBase58(),
      tokenOutMint: a.tokenOutMint.toBase58(),
      executionDeadline: a.executionDeadline.toNumber(),
      recipient:         a.recipient.toBase58(),
    };
  });
}

// ─── executeSwap (solver calls this after winning) ────────────────────────────

export interface ExecuteSwapParams {
  connection: Connection;
  wallet:     AnchorWallet;  // solver's wallet
  intent:     OnChainIntent;
}

export async function executeSwap(params: ExecuteSwapParams): Promise<string> {
  const { connection, wallet, intent } = params;

  const provider  = getProvider(connection, wallet);
  const program   = getProgram(provider);
  const solver    = wallet.publicKey;
  const intentPDA = new PublicKey(intent.pda);

  // Fetch live intent to get stored user + recipient keys
  const intentAcc    = await (program.account as any).intentAccount.fetch(intentPDA);
  const userKey      = intentAcc.user      as PublicKey;
  const recipientKey = intentAcc.recipient as PublicKey;

  const tokenInMint  = new PublicKey(intent.tokenInMint);
  const tokenOutMint = new PublicKey(intent.tokenOutMint);

  const vaultPDA          = deriveVaultPDA(intentPDA);
  const solverTokenIn     = getAssociatedTokenAddressSync(tokenInMint,  solver);
  const solverTokenOut    = getAssociatedTokenAddressSync(tokenOutMint, solver);
  const recipientTokenOut = getAssociatedTokenAddressSync(tokenOutMint, recipientKey);

  // Pre-create recipient's token_out ATA (program has no init_if_needed — stack limit)
  const preIxs = [
    createAssociatedTokenAccountIdempotentInstruction(
      solver, recipientTokenOut, recipientKey, tokenOutMint,
    ),
  ];

  return program.methods
    .executeSwap()
    .accountsPartial({
      winner:         solver,
      intent:         intentPDA,
      user:           userKey,
      recipient:      recipientKey,
      tokenInMint,
      tokenOutMint,
      vault:          vaultPDA,
      winnerTokenIn:  solverTokenIn,
      winnerTokenOut: solverTokenOut,
      userTokenOut:   recipientTokenOut,
      tokenProgram:           TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram:          SystemProgram.programId,
    } as any)
    .preInstructions(preIxs)
    .rpc({ commitment: "confirmed" });
}
