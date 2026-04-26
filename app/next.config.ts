import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    resolveAlias: {
      // crypto-browserify is required by @solana/web3.js + @coral-xyz/anchor in the browser.
      // Turbopack applies this alias to ALL environments (client + server).
      // In the API Route Handler (Node.js), we work around this by polyfilling
      // window.crypto = globalThis.crypto inside the POST function before any crypto calls.
      // (Node.js 18+ — required by Next.js 16 — always has globalThis.crypto)
      crypto:  "crypto-browserify",
      stream:  "stream-browserify",
      buffer:  "buffer",
      process: "process/browser",
    },
  },
};

export default nextConfig;
