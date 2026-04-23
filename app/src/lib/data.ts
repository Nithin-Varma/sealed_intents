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

export const TOKENS: Token[] = [
  { symbol: "SOL",  name: "Solana",       color: "#9945FF", bg: "#1a0d33", bal: "12.45",     price: 158.4 },
  { symbol: "USDC", name: "USD Coin",     color: "#2775CA", bg: "#0a1a2e", bal: "1,240.00",  price: 1 },
  { symbol: "BONK", name: "Bonk",         color: "#F7931A", bg: "#2a1800", bal: "4,200,000", price: 0.000024 },
  { symbol: "JTO",  name: "Jito",         color: "#30D5C8", bg: "#001a1a", bal: "88.2",      price: 3.2 },
  { symbol: "WIF",  name: "dogwifhat",    color: "#E55B20", bg: "#2a0f00", bal: "320.5",     price: 2.1 },
  { symbol: "PYTH", name: "Pyth Network", color: "#E6DAFE", bg: "#1a1530", bal: "500.0",     price: 0.42 },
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
