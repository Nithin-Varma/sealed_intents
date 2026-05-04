"use client";

/**
 * Fetches live token prices from Jupiter Price API v2 (free, no key required).
 * Refreshes every 30 seconds. Falls back to the last known price on error.
 *
 * Only fetches prices for tokens that actually have market data (SOL, USDC, etc.).
 * Test stablecoins (tUSDC-A, tUSDC-B) are hardcoded at $1.
 */

import { useState, useEffect } from "react";

const JUPITER_PRICE_URL = "https://lite-api.jup.ag/price/v2";
const WSOL_MINT         = "So11111111111111111111111111111111111111112";

// Tokens with real market prices — keyed by symbol
const PRICE_MINTS: Record<string, string> = {
  SOL: WSOL_MINT,
};

// Stablecoins and test tokens — always $1
const STABLE_SYMBOLS = new Set(["tUSDC-A", "tUSDC-B", "USDC", "USDT"]);

export type LivePrices = Record<string, number>;

const FALLBACK_PRICES: LivePrices = {
  SOL:      158.4,
  "tUSDC-A": 1,
  "tUSDC-B": 1,
  USDC:      1,
  USDT:      1,
};

export function useTokenPrices(): LivePrices {
  const [prices, setPrices] = useState<LivePrices>(FALLBACK_PRICES);

  useEffect(() => {
    const fetchPrices = async () => {
      try {
        const mints = Object.values(PRICE_MINTS).join(",");
        const res   = await fetch(`${JUPITER_PRICE_URL}?ids=${mints}`, { cache: "no-store" });
        if (!res.ok) return;
        const json  = await res.json();

        const updated: LivePrices = { ...STABLE_SYMBOLS.size > 0 ? Object.fromEntries([...STABLE_SYMBOLS].map(s => [s, 1])) : {} };

        for (const [symbol, mint] of Object.entries(PRICE_MINTS)) {
          const raw = parseFloat(json?.data?.[mint]?.price ?? "0");
          if (raw > 0) updated[symbol] = raw;
        }

        if (Object.keys(updated).length > 0) {
          setPrices(prev => ({ ...prev, ...updated }));
        }
      } catch {
        // network error — keep existing prices
      }
    };

    fetchPrices();
    const id = setInterval(fetchPrices, 30_000);
    return () => clearInterval(id);
  }, []);

  return prices;
}

/** Convert a price map into a display function: token → price in USD */
export function getTokenPrice(prices: LivePrices, symbol: string): number {
  if (STABLE_SYMBOLS.has(symbol)) return 1;
  return prices[symbol] ?? FALLBACK_PRICES[symbol] ?? 1;
}
