export interface Token {
  symbol: string;
  name: string;
  color: string;
  bg: string;
  bal: string;
  price: number;
}

export interface Intent {
  id: string;
  sell: string;
  buy: string;
  minFill: string;
  status: "open" | "computing" | "settled" | "executed" | "failed";
  time: string;
  solvers?: number;
  fill?: string;
}

export interface FeedItem {
  addr: string;
  sell: string;
  buy: string;
  ago: string;
}

// Must stay in sync with DEVNET_TOKENS in lib/tokens.ts
// symbol keys are used to link display info ↔ on-chain mint addresses
export const TOKENS: Token[] = [
  { symbol: "SOL",     name: "Wrapped SOL (Devnet)",        color: "#9945FF", bg: "#1a0d33", bal: "0.00", price: 158.4 },
  { symbol: "tUSDC-A", name: "Test USDC Token A",           color: "#2775CA", bg: "#0a1a2e", bal: "0.00", price: 1 },
  { symbol: "tUSDC-B", name: "Test USDC Token B",           color: "#22c55e", bg: "#0a1f0f", bal: "0.00", price: 1 },
  { symbol: "USDC",    name: "USD Coin (Devnet)",            color: "#2775CA", bg: "#0a1a2e", bal: "0.00", price: 1 },
  { symbol: "dUSDC",   name: "Dummy USDC (Umbra devnet)",   color: "#2775CA", bg: "#0a1a2e", bal: "0.00", price: 1 },
  { symbol: "dUSDT",   name: "Dummy USDT (Umbra devnet)",   color: "#26A17B", bg: "#0a1a14", bal: "0.00", price: 1 },
];

export const MOCK_INTENTS: Intent[] = [
  { id: "INT-001", sell: "2.5 SOL",  buy: "USDC", minFill: "400 USDC",  status: "open",     time: "0:22",    solvers: 4 },
  { id: "INT-002", sell: "500 USDC", buy: "SOL",  minFill: "3.0 SOL",   status: "computing", time: "—",      solvers: 7 },
  { id: "INT-003", sell: "100 USDC", buy: "JTO",  minFill: "12 JTO",    status: "settled",  time: "2m ago",  fill: "14.2 JTO" },
  { id: "INT-004", sell: "1.0 SOL",  buy: "USDC", minFill: "155 USDC",  status: "executed", time: "18m ago", fill: "162 USDC" },
  { id: "INT-005", sell: "200 USDC", buy: "BONK", minFill: "700K BONK", status: "failed",   time: "1h ago",  fill: "—" },
];

export const FEED_INIT: FeedItem[] = [
  { addr: "7xKp...3mNq", sell: "3.2 SOL",   buy: "USDC", ago: "3s" },
  { addr: "9vRt...8bLw", sell: "1000 USDC", buy: "SOL",  ago: "11s" },
  { addr: "3hFm...2cXp", sell: "44 JTO",    buy: "USDC", ago: "28s" },
  { addr: "Bk9s...7qAz", sell: "0.8 SOL",   buy: "WIF",  ago: "45s" },
];
