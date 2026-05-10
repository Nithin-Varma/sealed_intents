"use client";

import { useMemo } from "react";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletAdapterNetwork } from "@solana/wallet-adapter-base";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import {
  // ── Tier 1: most popular (also auto-detect via Wallet Standard) ──────────
  PhantomWalletAdapter,
  SolflareWalletAdapter,
  CoinbaseWalletAdapter,

  // ── Tier 2: dev / power users ─────────────────────────────────────────────
  LedgerWalletAdapter,
  TrezorWalletAdapter,
  KeystoneWalletAdapter,
  TorusWalletAdapter,
  NightlyWalletAdapter,
  AvanaWalletAdapter,
  SkyWalletAdapter,
  NufiWalletAdapter,
  FractalWalletAdapter,
  TokenaryWalletAdapter,

  // ── Tier 3: broad mobile / regional coverage ──────────────────────────────
  MathWalletAdapter,
  Coin98WalletAdapter,
  TrustWalletAdapter,
  TokenPocketWalletAdapter,
  BitgetWalletAdapter,
  BitKeepWalletAdapter,
  CloverWalletAdapter,
  HuobiWalletAdapter,
  SafePalWalletAdapter,
  BitpieWalletAdapter,
  CoinhubWalletAdapter,
  HyperPayWalletAdapter,
  SaifuWalletAdapter,
  SalmonWalletAdapter,
  SolongWalletAdapter,
  OntoWalletAdapter,
  AlphaWalletAdapter,
  SpotWalletAdapter,
  KrystalWalletAdapter,
  XDEFIWalletAdapter,
  NekoWalletAdapter,
} from "@solana/wallet-adapter-wallets";
import { clusterApiUrl } from "@solana/web3.js";
import { UmbraProvider } from "@/lib/useUmbra";

// Wallet adapter modal styles — overridden in globals.css
import "@solana/wallet-adapter-react-ui/styles.css";

const DEVNET_RPC =
  process.env.NEXT_PUBLIC_RPC_URL ?? clusterApiUrl(WalletAdapterNetwork.Devnet);

export default function WalletContextProvider({ children }: { children: React.ReactNode }) {
  const wallets = useMemo(
    () => [
      // Wallet Standard wallets (Phantom, Solflare, Backpack, etc.)
      // auto-detect — explicit adapters are fallback for older versions
      new PhantomWalletAdapter(),
      new SolflareWalletAdapter(),
      new CoinbaseWalletAdapter(),

      // Hardware wallets
      new LedgerWalletAdapter(),
      new TrezorWalletAdapter(),
      new KeystoneWalletAdapter(),

      // Dev / power user
      new TorusWalletAdapter(),
      new NightlyWalletAdapter(),
      new AvanaWalletAdapter(),
      new SkyWalletAdapter(),
      new NufiWalletAdapter(),
      new FractalWalletAdapter(),
      new TokenaryWalletAdapter(),

      // Broad coverage
      new MathWalletAdapter(),
      new Coin98WalletAdapter(),
      new TrustWalletAdapter(),
      new TokenPocketWalletAdapter(),
      new BitgetWalletAdapter(),
      new BitKeepWalletAdapter(),
      new CloverWalletAdapter(),
      new HuobiWalletAdapter(),
      new SafePalWalletAdapter(),
      new BitpieWalletAdapter(),
      new CoinhubWalletAdapter(),
      new HyperPayWalletAdapter(),
      new SaifuWalletAdapter(),
      new SalmonWalletAdapter(),
      new SolongWalletAdapter(),
      new OntoWalletAdapter(),
      new AlphaWalletAdapter(),
      new SpotWalletAdapter(),
      new KrystalWalletAdapter(),
      new XDEFIWalletAdapter(),
      new NekoWalletAdapter(),
    ],
    []
  );

  return (
    <ConnectionProvider endpoint={DEVNET_RPC}>
      <WalletProvider wallets={wallets} autoConnect>
        <WalletModalProvider>
          {/* UmbraProvider lives here so it persists across page navigation */}
          <UmbraProvider>{children}</UmbraProvider>
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
