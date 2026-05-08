"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { useConnection } from "@solana/wallet-adapter-react";
import { useAnchorWallet } from "@solana/wallet-adapter-react";
import {
  getEncryptedBalanceQuerierFunction,
  getUserAccountQuerierFunction,
} from "@umbra-privacy/sdk";
import {
  createUmbraClient,
  ensureDerivedSignerFunded,
  umbraRegister,
  umbraShield,
  umbraUnshield,
} from "./umbra";
import { UMBRA_SHIELDABLE_TOKENS, WSOL_MINT, fromBaseUnits } from "./tokens";

export type UmbraStatus =
  | "idle"
  | "initializing"
  | "unregistered"
  | "registering"
  | "ready"
  | "error";

export interface ShieldedBalance {
  symbol:  string;
  mint:    string;
  amount:  string;
  raw:     bigint;
}

export interface UseUmbraReturn {
  status:           UmbraStatus;
  error:            string | null;
  umbraAddress:     string | null;
  shieldedBalances: ShieldedBalance[];
  init:             () => Promise<void>;
  register:         () => Promise<void>;
  shield:           (mint: string, decimals: number, amount: bigint) => Promise<void>;
  unshield:         (mint: string, amount: bigint) => Promise<void>;
  refreshBalances:  () => Promise<void>;
  isShielding:      boolean;
}

export function useUmbra(): UseUmbraReturn {
  const { signMessage, connected } = useWallet();
  const anchorWallet = useAnchorWallet();
  const { connection } = useConnection();

  const clientRef = useRef<any>(null);
  const signerRef = useRef<any>(null);

  const [status,           setStatus]           = useState<UmbraStatus>("idle");
  const [error,            setError]            = useState<string | null>(null);
  const [umbraAddress,     setUmbraAddress]     = useState<string | null>(null);
  const [shieldedBalances, setShieldedBalances] = useState<ShieldedBalance[]>([]);
  const [isShielding,      setIsShielding]      = useState(false);

  // Reset on disconnect
  useEffect(() => {
    if (!connected) {
      clientRef.current = null;
      signerRef.current = null;
      setStatus("idle");
      setUmbraAddress(null);
      setShieldedBalances([]);
      setError(null);
    }
  }, [connected]);

  // ── balance refresh ────────────────────────────────────────────────────────
  const refreshBalancesInternal = useCallback(async (client: any) => {
    if (!client) return;
    try {
      const query  = getEncryptedBalanceQuerierFunction({ client });
      const mints  = UMBRA_SHIELDABLE_TOKENS.map(t => t.mint.toBase58() as any);
      const result = await query(mints);

      const updated: ShieldedBalance[] = UMBRA_SHIELDABLE_TOKENS.map((token) => {
        const entry = result.get(token.mint.toBase58() as any);
        const raw   = entry?.state === "shared" ? (entry.balance as bigint) : BigInt(0);
        return {
          symbol: token.symbol,
          mint:   token.mint.toBase58(),
          amount: raw > BigInt(0) ? fromBaseUnits(raw, token.decimals) : "0",
          raw,
        };
      });
      setShieldedBalances(updated);
    } catch (e) {
      console.warn("[useUmbra] balance refresh failed:", e);
    }
  }, []);

  const refreshBalances = useCallback(async () => {
    if (clientRef.current) await refreshBalancesInternal(clientRef.current);
  }, [refreshBalancesInternal]);

  // ── init ───────────────────────────────────────────────────────────────────
  const init = useCallback(async () => {
    if (!signMessage || !connected) return;
    if (status === "initializing" || status === "ready") return;

    setStatus("initializing");
    setError(null);

    try {
      const { client, signer } = await createUmbraClient(signMessage);
      clientRef.current = client;
      signerRef.current = signer;

      const addr = signer.address as string;
      setUmbraAddress(addr);

      // Check if already registered
      try {
        const fetchAccount = getUserAccountQuerierFunction({ client });
        const account      = await fetchAccount(addr as any);
        if (account && account.state !== "non_existent") {
          setStatus("ready");
          await refreshBalancesInternal(client);
          return;
        }
      } catch { /* account doesn't exist yet */ }

      setStatus("unregistered");
    } catch (e: any) {
      console.error("[useUmbra] init failed:", e);
      setError(e?.message ?? "Failed to initialize Umbra");
      setStatus("error");
    }
  }, [signMessage, connected, status, refreshBalancesInternal]);

  // ── register ───────────────────────────────────────────────────────────────
  const register = useCallback(async () => {
    if (!clientRef.current || !signerRef.current || !anchorWallet) return;
    if (status === "registering") return;

    setStatus("registering");
    setError(null);

    try {
      // Fund derived signer with 0.1 SOL from main wallet if needed
      await ensureDerivedSignerFunded(
        signerRef.current.address,
        anchorWallet,
        connection,
      );
      await umbraRegister(clientRef.current);
      setStatus("ready");
      await refreshBalancesInternal(clientRef.current);
    } catch (e: any) {
      console.error("[useUmbra] register failed:", e);
      setError(e?.message ?? "Registration failed");
      setStatus("unregistered");
    }
  }, [status, anchorWallet, connection, refreshBalancesInternal]);

  // ── shield ─────────────────────────────────────────────────────────────────
  // Step 1: transfer from main wallet ATA → derived ATA  (main wallet signs)
  // Step 2: Umbra deposit: derived ATA → derived ETA     (derived signer)
  const shield = useCallback(async (mint: string, decimals: number, amount: bigint) => {
    if (!clientRef.current || !signerRef.current || !anchorWallet || status !== "ready") return;
    setIsShielding(true);
    setError(null);
    try {
      await umbraShield(
        clientRef.current,
        signerRef.current.address,
        mint,
        decimals,
        amount,
        anchorWallet,
        connection,
      );
      await refreshBalancesInternal(clientRef.current);
    } catch (e: any) {
      console.error("[useUmbra] shield failed:", e);
      setError(e?.message ?? "Shield failed");
    } finally {
      setIsShielding(false);
    }
  }, [status, anchorWallet, connection, refreshBalancesInternal]);

  // ── unshield ───────────────────────────────────────────────────────────────
  // ETA → main wallet ATA directly (pass main wallet address as destination)
  const unshield = useCallback(async (mint: string, amount: bigint) => {
    if (!clientRef.current || !anchorWallet || status !== "ready") return;
    setIsShielding(true);
    setError(null);
    try {
      const mainWalletAddress = anchorWallet.publicKey.toBase58();
      await umbraUnshield(clientRef.current, mainWalletAddress, mint, amount);
      await refreshBalancesInternal(clientRef.current);
    } catch (e: any) {
      console.error("[useUmbra] unshield failed:", e);
      setError(e?.message ?? "Unshield failed");
    } finally {
      setIsShielding(false);
    }
  }, [status, anchorWallet, refreshBalancesInternal]);

  return {
    status, error, umbraAddress, shieldedBalances,
    init, register, shield, unshield, refreshBalances,
    isShielding,
  };
}
