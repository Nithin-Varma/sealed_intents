/**
 * IKA Service Layer — ParleySwap Cross-Chain Integration
 *
 * IKA Pre-Alpha is LIVE on Solana devnet. No new program deployment needed.
 *
 * ─── Confirmed Pre-Alpha Endpoints ───────────────────────────────────────────
 *  dWallet gRPC:  https://pre-alpha-dev-1.ika.ika-network.net:443
 *  Solana RPC:    https://api.devnet.solana.com
 *  Program ID:    87W54kGYFQ1rgWqMeu4XTPHWXWmXSQCcjm8vCTfiq1oY
 *
 * ─── Two integration paths (both use IKA's deployed program) ─────────────────
 *
 *  PATH 1 — gRPC off-chain (what this file uses, wired through /api/ika/):
 *    Backend calls IKA's gRPC service directly.
 *    No new Anchor program needed. Just Next.js API route → gRPC.
 *
 *  PATH 2 — Anchor CPI (on-chain settlement enforcement, optional upgrade):
 *    Add to Cargo.toml of your existing Anchor program:
 *      ika-dwallet-anchor = { git = "https://github.com/dwallet-labs/ika-pre-alpha" }
 *    Then in your settlement instruction:
 *      ika_dwallet_anchor::cpi::approve_message(ctx, message_approval)?;
 *    This enforces: "ETH only unlocked after SOL is confirmed on-chain."
 *    IKA's program ID: 87W54kGYFQ1rgWqMeu4XTPHWXWmXSQCcjm8vCTfiq1oY
 *
 * ─── 2PC-MPC Architecture ────────────────────────────────────────────────────
 *  • User share  — derived from EVM wallet signature (stays client-side)
 *  • Network share — IKA's validator set running on Solana devnet
 *  • Both required → zero-trust, neither party can sign alone
 *  • Curve: SECP256K1 for ETH + BTC, EdDSA for Solana-native assets
 *
 * ─── Umbra compatibility ─────────────────────────────────────────────────────
 *  Umbra (ETAs) and IKA operate at completely separate layers — zero conflict:
 *  • IKA   → controls native ETH/BTC via cross-chain ECDSA signing
 *  • Umbra → shields Solana SPL tokens into Encrypted Token Accounts
 *
 *  They chain perfectly for ParleySwap:
 *  ETH ──[IKA 2PC-MPC]──► SOL arrives on-chain ──[Umbra auto-shield]──► ETA
 *  Result: bridgeless entry + fully private Solana balance
 *
 * Pre-Alpha disclaimer:
 *  Single mock signer (not real distributed MPC). Data wiped at Alpha 1.
 *  All interfaces subject to change.
 */

import type { IkaChain } from "./chains";

// ─── Public constants (safe to expose — these are devnet/pre-alpha endpoints) ──
export const IKA_GRPC_ENDPOINT = "https://pre-alpha-dev-1.ika.ika-network.net:443";
export const IKA_PROGRAM_ID    = "87W54kGYFQ1rgWqMeu4XTPHWXWmXSQCcjm8vCTfiq1oY";
export const IKA_SOLANA_RPC    = "https://api.devnet.solana.com";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface DWalletInfo {
  /** Solana PDA for this dWallet (IKA program: 87W54k…) */
  dwalletId: string;
  /** Native ETH/BTC address where user deposits funds */
  depositAddress: string;
  chain: IkaChain;
  /** EVM address that co-authorizes (provides user share) for this dWallet */
  ownerEvmAddress: string;
  network: "mock" | "pre-alpha" | "mainnet";
  ikaGrpcEndpoint: string;
  ikaProgramId: string;
  publicKey?: string;
  fallbackReason?: string;
}

export interface SettlementResult {
  sourceTxHash: string;  // ETH/BTC tx hash
  solanaTxSig:  string;  // Solana confirmation
}

export interface DepositStatus {
  confirmed: boolean;
  status: "confirmed" | "waiting" | "missing_rpc" | "rpc_error" | "unsupported_chain";
  message?: string;
  balanceWei?: string;
  expectedWei?: string;
}

// ─── Client → API route helpers ───────────────────────────────────────────────

/**
 * Get or create an IKA dWallet for a connected EVM address.
 *
 * dWallet is a Solana PDA owned by IKA's program (87W54k…) on devnet.
 * It controls a native ETH or BTC address via 2PC-MPC.
 * Same EVM address → same dWallet (deterministic per user+chain).
 *
 * Calls /api/ika/dwallet which talks to IKA's gRPC endpoint.
 * No Sui. No SUI coins. Normal SOL fees only.
 */
export async function getOrCreateDWallet(
  evmAddress: string,
  chain: IkaChain,
): Promise<DWalletInfo> {
  const res = await fetch("/api/ika/dwallet", {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify({ evmAddress, chain }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: "Network error" }));
    throw new Error((err as { error?: string }).error ?? "Failed to create dWallet");
  }
  return res.json() as Promise<DWalletInfo>;
}

/**
 * Request IKA to co-sign the cross-chain settlement transaction.
 *
 * Flow:
 *  1. Solana leg confirmed: solver sent SOL/USDC to receiveAddress
 *  2. User's EVM wallet signs an approval message (their user share)
 *  3. IKA's validators provide the network share
 *  4. ECDSA signature produced → ETH/BTC tx broadcast on source chain
 *  5. Assets move natively: dWallet deposit address → solver's address
 */
export async function requestSettlementSign(
  dwalletId:        string,
  intentId:         string,
  userEvmSignature: string,
): Promise<SettlementResult> {
  const res = await fetch("/api/ika/sign", {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify({ dwalletId, intentId, userEvmSignature }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: "Settlement failed" }));
    throw new Error((err as { error?: string }).error ?? "Failed to request co-signature");
  }
  return res.json() as Promise<SettlementResult>;
}

export async function checkDepositStatus(
  chain: IkaChain,
  depositAddress: string,
  expectedAmount?: string,
): Promise<DepositStatus> {
  const res = await fetch("/api/ika/deposit-status", {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify({ chain, depositAddress, expectedAmount }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: "Deposit monitor failed" }));
    throw new Error((err as { error?: string; message?: string }).error ?? (err as { message?: string }).message ?? "Deposit monitor failed");
  }
  return res.json() as Promise<DepositStatus>;
}

// ─── Utilities ────────────────────────────────────────────────────────────────

export function shortAddr(addr: string, chars = 6): string {
  if (!addr || addr.length <= chars * 2 + 3) return addr;
  return `${addr.slice(0, chars)}…${addr.slice(-chars)}`;
}

export function chainNativeAsset(chain: IkaChain): string {
  return chain === "ethereum" ? "ETH" : "BTC";
}

export function chainLabel(chain: IkaChain): string {
  return chain === "ethereum" ? "Ethereum" : "Bitcoin";
}
