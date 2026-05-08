import { PublicKey } from "@solana/web3.js";
import { DEVNET_MINTS } from "./addresses";

export interface DevnetToken {
  symbol:   string;
  name:     string;
  mint:     PublicKey;
  decimals: number;
  color:    string;
  bg:       string;
  price:    number; // rough display price only
}

// ─────────────────────────────────────────────────────────────────────────────
// Devnet mint addresses
// ─────────────────────────────────────────────────────────────────────────────

// Wrapped SOL — same address on all Solana clusters
export const WSOL_MINT   = "So11111111111111111111111111111111111111112";

// Imported from config/addresses.ts — edit there, not here
export const TOKEN_A_MINT = DEVNET_MINTS.TUSDC_A; // tUSDC-A
export const TOKEN_B_MINT = DEVNET_MINTS.TUSDC_B; // tUSDC-B

// Real devnet USDC/USDT
export const DEVNET_USDC_MINT = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";

// ─── Umbra-initialized mints (devnet) ─────────────────────────────────────────
// Only these mints have their X25519 encryption key registered on the Umbra devnet program.
// Get test tokens from: https://faucet.umbraprivacy.com/
export const UMBRA_DUSDC_MINT = "4oG4sjmopf5MzvTHLE8rpVJ2uyczxfsw2K84SUTpNDx7"; // dUSDC
export const UMBRA_DUSDT_MINT = "DXQwBNGgyQ2BzGWxEriJPVmXYFQBsQbXvfvfSNTaJkL6"; // dUSDT

/** Tokens that can actually be shielded into Umbra ETAs on devnet */
export const UMBRA_SHIELDABLE_TOKENS: DevnetToken[] = [
  {
    symbol:   "SOL",
    name:     "Wrapped SOL (Devnet)",
    mint:     new PublicKey(WSOL_MINT),
    decimals: 9,
    color:    "#9945FF",
    bg:       "#1a0d33",
    price:    158.4,
  },
  {
    symbol:   "dUSDC",
    name:     "Dummy USDC (Umbra devnet)",
    mint:     new PublicKey(UMBRA_DUSDC_MINT),
    decimals: 6,
    color:    "#2775CA",
    bg:       "#0a1a2e",
    price:    1,
  },
  {
    symbol:   "dUSDT",
    name:     "Dummy USDT (Umbra devnet)",
    mint:     new PublicKey(UMBRA_DUSDT_MINT),
    decimals: 6,
    color:    "#26A17B",
    bg:       "#0a1a14",
    price:    1,
  },
];

export const DEVNET_TOKENS: DevnetToken[] = [
  {
    symbol:   "SOL",
    name:     "Wrapped SOL (Devnet)",
    mint:     new PublicKey(WSOL_MINT),
    decimals: 9,
    color:    "#9945FF",
    bg:       "#1a0d33",
    price:    158.4,
  },
  {
    symbol:   "tUSDC-A",
    name:     "Test USDC Token A",
    mint:     new PublicKey(TOKEN_A_MINT),
    decimals: 6,
    color:    "#2775CA",
    bg:       "#0a1a2e",
    price:    1,
  },
  {
    symbol:   "tUSDC-B",
    name:     "Test USDC Token B",
    mint:     new PublicKey(TOKEN_B_MINT),
    decimals: 6,
    color:    "#22c55e",
    bg:       "#0a1f0f",
    price:    1,
  },
  {
    symbol:   "USDC",
    name:     "USD Coin (Devnet)",
    mint:     new PublicKey(DEVNET_USDC_MINT),
    decimals: 6,
    color:    "#2775CA",
    bg:       "#0a1a2e",
    price:    1,
  },
  // Uncomment and fill in addresses once you have them:
  // {
  //   symbol:   "USDC",
  //   name:     "USD Coin (Devnet)",
  //   mint:     new PublicKey(DEVNET_USDC_MINT),
  //   decimals: 6,
  //   color:    "#2775CA",
  //   bg:       "#0a1a2e",
  //   price:    1,
  // },
  // {
  //   symbol:   "USDT",
  //   name:     "Tether USD (Devnet)",
  //   mint:     new PublicKey(DEVNET_USDT_MINT),
  //   decimals: 6,
  //   color:    "#26A17B",
  //   bg:       "#0a1a14",
  //   price:    1,
  // },
];

// ─── helpers ─────────────────────────────────────────────────────────────────

/** Convert human amount ("1.5") to base units BigInt for the given token decimals */
export function toBaseUnits(amount: string, decimals: number): bigint {
  const [whole, frac = ""] = amount.split(".");
  const fracPadded = frac.slice(0, decimals).padEnd(decimals, "0");
  return BigInt(whole + fracPadded);
}

/** Convert base units BigInt back to a human-readable string */
export function fromBaseUnits(amount: bigint, decimals: number): string {
  const s    = amount.toString().padStart(decimals + 1, "0");
  const intPart  = s.slice(0, s.length - decimals) || "0";
  const fracPart = s.slice(s.length - decimals).replace(/0+$/, "");
  return fracPart ? `${intPart}.${fracPart}` : intPart;
}

/** Find a DevnetToken by mint address string */
export function tokenByMint(mint: string): DevnetToken | undefined {
  return DEVNET_TOKENS.find((t) => t.mint.toBase58() === mint);
}
