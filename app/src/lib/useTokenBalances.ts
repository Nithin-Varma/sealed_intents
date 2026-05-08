"use client";

/**
 * Fetches live token balances for the connected wallet.
 * Returns a Record<symbol, string> (e.g. { SOL: "1.2300", "tUSDC-A": "500.00" }).
 * Auto-refreshes every 30 seconds.
 */

import { useEffect, useState, useCallback } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { DEVNET_TOKENS, UMBRA_SHIELDABLE_TOKENS } from "./tokens";

// Unified list for balance lookups (deduped by mint)
const ALL_TRACKED_TOKENS = [
  ...DEVNET_TOKENS,
  ...UMBRA_SHIELDABLE_TOKENS.filter(
    (u) => !DEVNET_TOKENS.some((d) => d.mint.toBase58() === u.mint.toBase58()),
  ),
];

// SPL Token program ID (same on all clusters)
const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");

export type Balances = Record<string, string>; // symbol → human-readable string

/**
 * Format a balance string for compact UI display.
 * "7000000000000" → "7.00T", "500000" → "500.00K", "1234.5678" → "1234.57"
 */
export function fmtBal(raw: string, decimals = 2): string {
  const n = parseFloat(raw);
  if (isNaN(n) || raw === "") return raw;
  if (n === 0)              return "0";
  if (n >= 1_000_000_000_000) return `${(n / 1_000_000_000_000).toFixed(decimals)}T`;
  if (n >= 1_000_000_000)     return `${(n / 1_000_000_000).toFixed(decimals)}B`;
  if (n >= 1_000_000)         return `${(n / 1_000_000).toFixed(decimals)}M`;
  if (n >= 1_000)             return `${(n / 1_000).toFixed(decimals)}K`;
  if (n < 0.0001 && n > 0)   return n.toFixed(6);
  return n.toFixed(decimals);
}

export function useTokenBalances(): Balances {
  const { connection }          = useConnection();
  const { publicKey } = useWallet();
  const [balances, setBalances]  = useState<Balances>({});

  const fetchBalances = useCallback(async () => {
    if (!publicKey) {
      setBalances({});
      return;
    }

    try {
      const result: Balances = {};

      // ── Native SOL balance ──────────────────────────────────────────────────
      const lamports = await connection.getBalance(publicKey, "confirmed");
      result["SOL"] = (lamports / 1_000_000_000).toFixed(4);

      // ── SPL token balances (one RPC call for all ATAs) ──────────────────────
      const tokenAccounts = await connection.getParsedTokenAccountsByOwner(
        publicKey,
        { programId: TOKEN_PROGRAM_ID },
        "confirmed",
      );

      for (const { account } of tokenAccounts.value) {
        const info = (account.data as any).parsed?.info;
        if (!info) continue;
        const mint: string         = info.mint;
        const uiAmount: string     = info.tokenAmount?.uiAmountString ?? "0";
        const token = ALL_TRACKED_TOKENS.find((t) => t.mint.toBase58() === mint);
        if (token) result[token.symbol] = uiAmount;
      }

      // Zero-fill any token whose ATA doesn't exist yet
      for (const t of ALL_TRACKED_TOKENS) {
        if (!(t.symbol in result)) result[t.symbol] = "0";
      }

      setBalances(result);
    } catch (err) {
      console.warn("[useTokenBalances] fetch failed:", err);
    }
  }, [connection, publicKey]);

  useEffect(() => {
    fetchBalances();
    const id = setInterval(fetchBalances, 30_000);
    return () => clearInterval(id);
  }, [fetchBalances]);

  return balances;
}
