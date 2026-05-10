"use client";

/**
 * UmbraContext — single shared Umbra session across the entire app.
 *
 * Lives at the root layout level so it never unmounts when navigating
 * between pages. Components call useUmbra() to get the shared state.
 * Signing happens at most ONCE per browser session per wallet connection.
 */

import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
  type ReactNode,
} from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { useConnection } from "@solana/wallet-adapter-react";
import { useAnchorWallet } from "@solana/wallet-adapter-react";
import {
  getEncryptedBalanceQuerierFunction,
  getUserAccountQuerierFunction,
} from "@umbra-privacy/sdk";
import { PublicKey, Keypair } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import {
  createUmbraClient,
  ensureDerivedSignerFunded,
  umbraRegister,
  umbraShield,
  umbraShieldFromDerived,
  umbraUnshield,
  umbraWithdrawFromEta,
} from "./umbra";
import { createPrivateIntent } from "./programClient";
import type { DevnetToken } from "./tokens";
import { UMBRA_SHIELDABLE_TOKENS, fromBaseUnits } from "./tokens";

// ─── Types ────────────────────────────────────────────────────────────────────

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

export interface UmbraContextValue {
  status:            UmbraStatus;
  error:             string | null;
  umbraAddress:      string | null;
  shieldedBalances:  ShieldedBalance[];
  derivedBalances:   ShieldedBalance[];
  init:              () => Promise<void>;
  register:          () => Promise<void>;
  shield:            (mint: string, decimals: number, amount: bigint) => Promise<void>;
  shieldFromSwap:    (mint: string, decimals: number, amount: bigint) => Promise<void>;
  /** destination defaults to main wallet; pass any address to unshield there instead */
  unshield:          (mint: string, decimals: number, amount: bigint, destination?: string) => Promise<void>;
  /**
   * Private-to-private swap: ETA → derived ATA → on-chain intent → auto-shield output back to ETA.
   * The main wallet is never involved. No Phantom popup.
   */
  privateSwap: (
    fromToken: DevnetToken,
    toToken:   DevnetToken,
    amountIn:  string,
    minFill:   string,
    windowKey: string,
  ) => Promise<{ signature: string; intentPDA: string }>;
  refreshBalances:   () => Promise<void>;
  refreshDerived:    () => Promise<void>;
  isShielding:       boolean;
  isAutoShielding:   boolean;   // background auto-shield in progress
  shieldStep:        string | null;
  privateSwapStep:   string | null;   // "withdraw" | "intent" | null
}

// ─── Context ─────────────────────────────────────────────────────────────────

const UmbraCtx = createContext<UmbraContextValue | null>(null);

export function useUmbra(): UmbraContextValue {
  const ctx = useContext(UmbraCtx);
  if (!ctx) throw new Error("useUmbra must be used inside <UmbraProvider>");
  return ctx;
}

// ─── Provider ─────────────────────────────────────────────────────────────────

export function UmbraProvider({ children }: { children: ReactNode }) {
  const { signMessage, connected } = useWallet();
  const anchorWallet = useAnchorWallet();
  const { connection } = useConnection();

  // These refs hold the actual SDK objects — survive re-renders
  const clientRef  = useRef<any>(null);
  const signerRef  = useRef<any>(null);
  const keypairRef = useRef<Keypair | null>(null);

  const [status,           setStatus]           = useState<UmbraStatus>("idle");
  const [error,            setError]            = useState<string | null>(null);
  const [umbraAddress,     setUmbraAddress]     = useState<string | null>(null);
  const [shieldedBalances, setShieldedBalances] = useState<ShieldedBalance[]>([]);
  const [derivedBalances,  setDerivedBalances]  = useState<ShieldedBalance[]>([]);
  const [isShielding,      setIsShielding]      = useState(false);
  const [isAutoShielding,  setIsAutoShielding]  = useState(false);
  const [shieldStep,       setShieldStep]       = useState<string | null>(null);
  const [privateSwapStep,  setPrivateSwapStep]  = useState<string | null>(null);

  // Tracks mints currently being auto-shielded to prevent concurrent duplicate shields
  const autoShieldInProgress = useRef<Set<string>>(new Set());

  // Reset everything when wallet disconnects
  useEffect(() => {
    if (!connected) {
      clientRef.current  = null;
      signerRef.current  = null;
      keypairRef.current = null;
      setStatus("idle");
      setUmbraAddress(null);
      setShieldedBalances([]);
      setDerivedBalances([]);
      setError(null);
    }
  }, [connected]);

  // ── balance refresh ──────────────────────────────────────────────────────────
  const refreshBalancesInternal = useCallback(async (client: any) => {
    if (!client) return;
    try {
      const query  = getEncryptedBalanceQuerierFunction({ client });
      const mints  = UMBRA_SHIELDABLE_TOKENS.map(t => t.mint.toBase58() as any);
      console.log("[Umbra] querying ETA balances…");
      const result = await query(mints);
      console.log("[Umbra] ETA balance query result:", result);

      const updated: ShieldedBalance[] = UMBRA_SHIELDABLE_TOKENS.map((token) => {
        const entry = result.get(token.mint.toBase58() as any);
        console.log(`[Umbra] ETA ${token.symbol}:`, entry);
        const raw   = entry?.state === "shared" ? (entry.balance as bigint) : BigInt(0);
        return {
          symbol: token.symbol,
          mint:   token.mint.toBase58(),
          amount: raw > BigInt(0) ? fromBaseUnits(raw, token.decimals) : "0",
          raw,
        };
      });
      setShieldedBalances(updated);
    } catch (e: any) {
      console.error("[Umbra] ETA balance query FAILED:", e);
      setError(`Could not read shielded balance: ${e?.message ?? "Unknown error"}`);
    }
  }, []);

  const refreshBalances = useCallback(async () => {
    if (clientRef.current) await refreshBalancesInternal(clientRef.current);
  }, [refreshBalancesInternal]);

  // ── derived ATA balances ─────────────────────────────────────────────────────
  const refreshDerived = useCallback(async () => {
    if (!umbraAddress) return;
    try {
      const derivedPk = new PublicKey(umbraAddress);
      const updated: ShieldedBalance[] = [];
      for (const token of UMBRA_SHIELDABLE_TOKENS) {
        if (token.symbol === "SOL") continue;
        const ata = getAssociatedTokenAddressSync(token.mint, derivedPk);
        try {
          const info = await connection.getTokenAccountBalance(ata);
          const raw  = BigInt(info.value.amount);
          if (raw > 0n) {
            updated.push({
              symbol: token.symbol,
              mint:   token.mint.toBase58(),
              amount: fromBaseUnits(raw, token.decimals),
              raw,
            });
          }
        } catch { /* ATA doesn't exist or is empty */ }
      }
      setDerivedBalances(updated);
    } catch (e) {
      console.warn("[Umbra] derived balance refresh failed:", e);
    }
  }, [umbraAddress, connection]);

  // ── init ────────────────────────────────────────────────────────────────────
  const init = useCallback(async () => {
    if (!signMessage || !connected) return;
    // Already initializing or ready — don't re-sign
    if (status === "initializing" || status === "ready" || status === "registering") return;
    // If already have a client (e.g. was "error" then retried), don't re-sign unnecessarily
    if (clientRef.current && signerRef.current) {
      setStatus("ready");
      await refreshBalancesInternal(clientRef.current);
      return;
    }

    setStatus("initializing");
    setError(null);

    try {
      const { client, signer, keypair } = await createUmbraClient(signMessage);
      clientRef.current  = client;
      signerRef.current  = signer;
      keypairRef.current = keypair;

      const addr = signer.address as string;
      setUmbraAddress(addr);

      // Check registration status
      try {
        const fetchAccount = getUserAccountQuerierFunction({ client });
        const account      = await fetchAccount(addr as any);
        if (account && account.state !== "non_existent") {
          setStatus("ready");
          await refreshBalancesInternal(client);
          setTimeout(() => refreshDerived(), 200);
          return;
        }
      } catch { /* not registered yet */ }

      setStatus("unregistered");
    } catch (e: any) {
      console.error("[Umbra] init failed:", e);
      setError(e?.message ?? "Failed to initialize Umbra");
      setStatus("error");
    }
  }, [signMessage, connected, status, refreshBalancesInternal, refreshDerived]);

  // ── register ─────────────────────────────────────────────────────────────────
  const register = useCallback(async () => {
    if (!clientRef.current || !signerRef.current || !anchorWallet) return;
    if (status === "registering") return;

    setStatus("registering");
    setError(null);

    try {
      await ensureDerivedSignerFunded(
        signerRef.current.address,
        anchorWallet,
        connection,
      );
      await umbraRegister(clientRef.current);
      setStatus("ready");
      await refreshBalancesInternal(clientRef.current);
    } catch (e: any) {
      console.error("[Umbra] register failed:", e);
      setError(e?.message ?? "Registration failed");
      setStatus("unregistered");
    }
  }, [status, anchorWallet, connection, refreshBalancesInternal]);

  // ── shield ───────────────────────────────────────────────────────────────────
  const shield = useCallback(async (mint: string, decimals: number, amount: bigint) => {
    if (!clientRef.current || !signerRef.current || !anchorWallet || status !== "ready") {
      console.warn("[Umbra] shield: guard failed", { status, hasWallet: !!anchorWallet });
      setError("Wallet not ready — please reconnect.");
      return;
    }
    setIsShielding(true);
    setShieldStep("step1");
    setError(null);
    let currentStep = "step1";
    try {
      await umbraShield(
        clientRef.current,
        signerRef.current.address,
        mint,
        decimals,
        amount,
        anchorWallet,
        connection,
        (step: string) => { currentStep = step; setShieldStep(step); },
      );
      await refreshBalancesInternal(clientRef.current);
    } catch (e: any) {
      console.error("[Umbra] shield failed at", currentStep, e);
      setError(`Shield failed (${currentStep === "step2" ? "encryption" : "transfer"}): ${e?.message ?? "Unknown error"}`);
    } finally {
      setIsShielding(false);
      setShieldStep(null);
    }
  }, [status, anchorWallet, connection, refreshBalancesInternal]);

  // ── shieldFromSwap ────────────────────────────────────────────────────────────
  const shieldFromSwap = useCallback(async (mint: string, _decimals: number, amount: bigint) => {
    if (!clientRef.current || !signerRef.current || !anchorWallet || status !== "ready") {
      setError("Wallet not ready — please reconnect.");
      return;
    }
    setIsShielding(true);
    setShieldStep("step2");
    setError(null);
    try {
      await umbraShieldFromDerived(
        clientRef.current,
        signerRef.current.address,
        mint,
        amount,
        anchorWallet,
        connection,
      );
      await refreshBalancesInternal(clientRef.current);
      await refreshDerived();
    } catch (e: any) {
      console.error("[Umbra] shieldFromSwap failed:", e);
      setError(`Shield to ETA failed: ${e?.message ?? "Unknown error"}`);
    } finally {
      setIsShielding(false);
      setShieldStep(null);
    }
  }, [status, anchorWallet, connection, refreshBalancesInternal, refreshDerived]);

  // ── unshield ─────────────────────────────────────────────────────────────────
  // destination: any Solana address. Defaults to main wallet if omitted.
  const unshield = useCallback(async (
    mint:        string,
    decimals:    number,
    amount:      bigint,
    destination?: string,           // optional: send to any address, not just main wallet
  ) => {
    if (!clientRef.current || !signerRef.current || !keypairRef.current || !anchorWallet || status !== "ready") {
      setError("Wallet not ready — please reconnect.");
      return;
    }
    setIsShielding(true);
    setShieldStep("step1");
    setError(null);
    let currentStep = "step1";
    try {
      const umbraAddr = signerRef.current.address as string;
      const destAddr  = destination ?? anchorWallet.publicKey.toBase58();
      await ensureDerivedSignerFunded(umbraAddr, anchorWallet, connection);
      currentStep = "step2";
      setShieldStep("step2");
      await umbraUnshield(
        clientRef.current,
        umbraAddr,
        destAddr,
        mint,
        decimals,
        amount,
        keypairRef.current,
        connection,
      );
      await refreshBalancesInternal(clientRef.current);
    } catch (e: any) {
      console.error("[Umbra] unshield failed at", currentStep, e);
      setError(`Unshield failed: ${e?.message ?? "Unknown error"}`);
    } finally {
      setIsShielding(false);
      setShieldStep(null);
    }
  }, [status, anchorWallet, connection, refreshBalancesInternal]);

  // ── privateSwap ───────────────────────────────────────────────────────────────
  const privateSwap = useCallback(async (
    fromToken: DevnetToken,
    toToken:   DevnetToken,
    amountIn:  string,
    minFill:   string,
    windowKey: string,
  ): Promise<{ signature: string; intentPDA: string }> => {
    if (!clientRef.current || !signerRef.current || !keypairRef.current || !anchorWallet || status !== "ready") {
      throw new Error("Wallet not ready — please reconnect.");
    }

    const umbraAddr     = signerRef.current.address as string;
    const derivedKeypair = keypairRef.current;

    // Step 1: withdraw amount from ETA → derived ATA
    setPrivateSwapStep("withdraw");
    console.log("[privateSwap] step 1 — ETA → derived ATA…");
    const { toBaseUnits } = await import("./tokens");
    const amountBigInt = toBaseUnits(amountIn, fromToken.decimals);
    await ensureDerivedSignerFunded(umbraAddr, anchorWallet, connection);
    await umbraWithdrawFromEta(clientRef.current, umbraAddr, fromToken.mint.toBase58(), amountBigInt);
    console.log("[privateSwap] step 1 done — tokens at derived ATA, creating intent…");

    // Step 2: create on-chain intent (derived keypair as silent signer, output → derived address)
    setPrivateSwapStep("intent");
    const result = await createPrivateIntent({
      connection: connection,
      derivedKeypair,
      fromToken,
      toToken,
      amountIn,
      minFill,
      windowKey,
    });
    console.log("[privateSwap] step 2 done — intent created:", result);

    // Refresh ETA balance (will decrease by amountIn)
    await refreshBalancesInternal(clientRef.current);
    setPrivateSwapStep(null);

    // Auto-shield will pick up the output tokens automatically once the solver executes.
    return result;
  }, [status, anchorWallet, connection, refreshBalancesInternal]);

  // ── auto-shield: watch derivedBalances and shield immediately ────────────────
  // Runs whenever derivedBalances updates. Shields any tokens sitting at the
  // derived ATA without user interaction (no Phantom popup needed — derived
  // signer handles it entirely).
  useEffect(() => {
    if (status !== "ready") return;
    if (!clientRef.current || !signerRef.current || !anchorWallet) return;

    const pending = derivedBalances.filter(
      b => b.raw > 0n && !autoShieldInProgress.current.has(b.mint),
    );
    if (pending.length === 0) return;

    setIsAutoShielding(true);

    for (const b of pending) {
      const token = UMBRA_SHIELDABLE_TOKENS.find(t => t.mint.toBase58() === b.mint);
      if (!token) continue;

      autoShieldInProgress.current.add(b.mint);
      console.log(`[Umbra] auto-shielding ${b.amount} ${b.symbol} from derived ATA → ETA…`);

      umbraShieldFromDerived(
        clientRef.current,
        signerRef.current.address as string,
        b.mint,
        b.raw,
        anchorWallet,
        connection,
      ).then(async () => {
        autoShieldInProgress.current.delete(b.mint);
        // Remove from derivedBalances and refresh ETA balance
        setDerivedBalances(prev => prev.filter(d => d.mint !== b.mint));
        if (clientRef.current) await refreshBalancesInternal(clientRef.current);
        console.log(`[Umbra] auto-shield done for ${b.symbol}`);
        if (autoShieldInProgress.current.size === 0) setIsAutoShielding(false);
      }).catch(e => {
        console.error(`[Umbra] auto-shield failed for ${b.symbol}:`, e);
        autoShieldInProgress.current.delete(b.mint);
        if (autoShieldInProgress.current.size === 0) setIsAutoShielding(false);
      });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [derivedBalances, status]);

  const value: UmbraContextValue = {
    status, error, umbraAddress,
    shieldedBalances, derivedBalances,
    init, register, shield, shieldFromSwap, unshield, privateSwap,
    refreshBalances, refreshDerived,
    isShielding, isAutoShielding, shieldStep, privateSwapStep,
  };

  return <UmbraCtx.Provider value={value}>{children}</UmbraCtx.Provider>;
}
