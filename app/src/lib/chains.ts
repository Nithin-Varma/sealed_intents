/**
 * Multi-chain definitions for ParleySwap cross-chain swaps via IKA dWallets.
 * "solana" = existing native flow. "ethereum" / "bitcoin" = bridgeless via IKA.
 */

export type SourceChain = "solana" | "ethereum" | "bitcoin";
export type IkaChain    = Exclude<SourceChain, "solana">;

export interface ChainDef {
  id:            SourceChain;
  label:         string;
  nativeSymbol:  string;
  color:         string;
  /** Canonical assets users can send from this chain */
  assets:        string[];
  explorerTx:    (hash: string) => string;
}

export const CHAIN_DEFS: Record<SourceChain, ChainDef> = {
  solana: {
    id:           "solana",
    label:        "Solana",
    nativeSymbol: "SOL",
    color:        "#9945FF",
    assets:       ["SOL", "USDC", "JTO", "WIF", "BONK"],
    explorerTx:   (sig)  => `https://explorer.solana.com/tx/${sig}?cluster=devnet`,
  },
  ethereum: {
    id:           "ethereum",
    label:        "Ethereum",
    nativeSymbol: "ETH",
    color:        "#627EEA",
    assets:       ["ETH", "USDC", "USDT", "WBTC"],
    explorerTx:   (hash) => `https://etherscan.io/tx/${hash}`,
  },
  bitcoin: {
    id:           "bitcoin",
    label:        "Bitcoin",
    nativeSymbol: "BTC",
    color:        "#F7931A",
    assets:       ["BTC"],
    explorerTx:   (hash) => `https://mempool.space/tx/${hash}`,
  },
};

export const SOURCE_CHAINS: SourceChain[] = ["solana", "ethereum", "bitcoin"];

/** Validate a Solana base58 address (basic length + charset check) */
export function isValidSolanaAddress(addr: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(addr);
}

/** Validate an EVM 0x address */
export function isValidEvmAddress(addr: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(addr);
}
