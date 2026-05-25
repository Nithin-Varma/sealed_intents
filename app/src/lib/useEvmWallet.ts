"use client";

/**
 * Lightweight EVM wallet hook — works with MetaMask, Rabby, Coinbase Wallet,
 * any EIP-1193 provider. No wagmi / viem dependency needed.
 *
 * Used by ParleySwap's cross-chain swap flow (ETH/BTC → SOL via IKA dWallets).
 */

import { useState, useCallback, useEffect } from "react";


/* Extend Window so TypeScript knows about window.ethereum */
declare global {
  interface Window {
    ethereum?: EIP1193Provider;
  }
}

interface EIP1193Provider {
  request: <T = unknown>(args: { method: string; params?: unknown[] }) => Promise<T>;
  on:             (event: string, handler: (...args: unknown[]) => void) => void;
  removeListener: (event: string, handler: (...args: unknown[]) => void) => void;
  isMetaMask?:    boolean;
  isRabby?:       boolean;
}

export interface EvmWalletState {
  address:     string | null;
  chainId:     number | null;
  walletName:  string | null;    // "Rabby", "MetaMask", etc.
  connecting:  boolean;
  connected:   boolean;
  connect:     () => Promise<void>;
  disconnect:  () => void;
  signMessage: (msg: string) => Promise<string>;
}

function detectWalletName(eth: EIP1193Provider): string {
  if ((eth as { isRabby?: boolean }).isRabby)    return "Rabby";
  if (eth.isMetaMask) return "MetaMask";
  return "EVM Wallet";
}

export function useEvmWallet(): EvmWalletState {
  const [address,    setAddress]    = useState<string | null>(null);
  const [chainId,    setChainId]    = useState<number | null>(null);
  const [walletName, setWalletName] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  const getEth = () => (typeof window !== "undefined" ? window.ethereum : undefined);

  /* Restore existing session on mount */
  useEffect(() => {
    const eth = getEth();
    if (!eth) return;

    eth.request<string[]>({ method: "eth_accounts" }).then((accounts) => {
      if (accounts.length > 0) {
        setAddress(accounts[0]);
        setWalletName(detectWalletName(eth));
        eth.request<string>({ method: "eth_chainId" }).then((id) =>
          setChainId(parseInt(id, 16)),
        );
      }
    }).catch(() => {/* ignore */});

    const onAccounts = (...args: unknown[]) => {
      const accs = args[0] as string[];
      setAddress(accs[0] ?? null);
      if (!accs[0]) setChainId(null);
    };
    const onChain = (...args: unknown[]) => {
      setChainId(parseInt(args[0] as string, 16));
    };

    eth.on("accountsChanged", onAccounts);
    eth.on("chainChanged",    onChain);
    return () => {
      eth.removeListener("accountsChanged", onAccounts);
      eth.removeListener("chainChanged",    onChain);
    };
  }, []);

  const connect = useCallback(async () => {
    const eth = getEth();
    if (!eth) {
      /* No injected wallet — open Rabby download */
      window.open("https://rabby.io", "_blank");
      return;
    }
    setConnecting(true);
    try {
      const accounts = await eth.request<string[]>({ method: "eth_requestAccounts" });
      const chainHex = await eth.request<string>({ method: "eth_chainId" });
      setAddress(accounts[0]);
      setChainId(parseInt(chainHex, 16));
      setWalletName(detectWalletName(eth));
    } catch (e) {
      console.error("[useEvmWallet] connect failed:", e);
    } finally {
      setConnecting(false);
    }
  }, []);

  const disconnect = useCallback(() => {
    setAddress(null);
    setChainId(null);
  }, []);

  /** EIP-191 personal_sign */
  const signMessage = useCallback(async (msg: string): Promise<string> => {
    const eth = getEth();
    if (!address || !eth) throw new Error("EVM wallet not connected");
    return eth.request<string>({ method: "personal_sign", params: [msg, address] });
  }, [address]);

  return {
    address,
    chainId,
    walletName,
    connecting,
    connected: !!address,
    connect,
    disconnect,
    signMessage,
  };
}
