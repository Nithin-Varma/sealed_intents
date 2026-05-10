"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { useConnection, useAnchorWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { PublicKey } from "@solana/web3.js";
import { ILock, IShield, IArrow } from "./Icons";
import TokenSelector from "./TokenSelector";
import { TOKENS, Token } from "@/lib/data";
import { DEVNET_TOKENS, DevnetToken } from "@/lib/tokens";
import { createIntent, getSuggestedFill, FillSuggestion } from "@/lib/programClient";
import { useTokenBalances, fmtBal } from "@/lib/useTokenBalances";
import { useTokenPrices, getTokenPrice } from "@/lib/useTokenPrices";
import { useUmbra } from "@/lib/useUmbra";

interface SwapCardProps {
  connected: boolean;
  setPage: (p: string) => void;
  compact?: boolean;
}

type TxState = "idle" | "encrypting" | "signing" | "confirming" | "done" | "error";

const STATE_LABEL: Record<TxState, string> = {
  idle:       "Create Sealed Intent →",
  encrypting: "Encrypting min fill...",
  signing:    "Sign in wallet...",
  confirming: "Confirming on-chain...",
  done:       "Intent created! ✓",
  error:      "Transaction failed — retry",
};

// ─── AI Suggestion Card ───────────────────────────────────────────────────────

function AISuggestionPill({
  loading,
  suggestion,
  toSymbol,
  onUse,
}: {
  loading:    boolean;
  suggestion: FillSuggestion | null;
  toSymbol:   string;
  onUse:      (v: string) => void;
}) {
  const [tooltip, setTooltip] = useState(false);

  const dataLabel = suggestion
    ? suggestion.routeDataPoints > 0
      ? `${suggestion.routeDataPoints} swap${suggestion.routeDataPoints !== 1 ? "s" : ""} on this route`
      : `${suggestion.dataPoints} global swap${suggestion.dataPoints !== 1 ? "s" : ""} (new route)`
    : "";

  const confidenceColor =
    suggestion?.confidence === "high"   ? "#10b981" :
    suggestion?.confidence === "medium" ? "#f59e0b" : "#94a3b8";

  return (
    <div style={{ marginTop: 12, borderRadius: 14, background: "linear-gradient(135deg, rgba(109,40,217,.22) 0%, rgba(6,182,212,.1) 100%)", border: "1px solid rgba(139,92,246,.45)", padding: "12px 14px", position: "relative", overflow: "hidden" }}>

      {/* Animated shimmer top bar */}
      <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: 2, background: "linear-gradient(90deg, transparent 0%, #7c3aed 30%, #06b6d4 70%, transparent 100%)", opacity: 0.8 }} />

      {/* Subtle bg glow */}
      <div style={{ position: "absolute", top: -20, right: -20, width: 80, height: 80, borderRadius: "50%", background: "radial-gradient(circle, rgba(124,58,237,.15) 0%, transparent 70%)", pointerEvents: "none" }} />

      {loading ? (
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "2px 0" }}>
          <div style={{ width: 28, height: 28, borderRadius: 8, background: "rgba(124,58,237,.2)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14, flexShrink: 0 }}>✦</div>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: "#a78bfa", letterSpacing: ".05em", textTransform: "uppercase", marginBottom: 2 }}>AI Agent</div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ display: "inline-block", width: 9, height: 9, border: "1.5px solid rgba(124,58,237,.3)", borderTopColor: "#a78bfa", borderRadius: "50%" }} className="spin" />
              <span style={{ fontSize: 11, color: "#64748b" }}>Analyzing swap history…</span>
            </div>
          </div>
        </div>
      ) : suggestion?.suggestion ? (
        <div style={{ position: "relative", zIndex: 1 }}>

          {/* Header row */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <div style={{ width: 24, height: 24, borderRadius: 7, background: "linear-gradient(135deg, #5b21b6, #0891b2)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, flexShrink: 0 }}>✦</div>
              <span style={{ fontSize: 10.5, fontWeight: 800, color: "#c4b5fd", letterSpacing: ".08em", textTransform: "uppercase" }}>AI Agent</span>
              <span style={{ fontSize: 10, color: "#475569", fontWeight: 500 }}>· {dataLabel}</span>
            </div>

            {/* Info icon */}
            <div style={{ position: "relative" }}>
              <div
                onMouseEnter={() => setTooltip(true)}
                onMouseLeave={() => setTooltip(false)}
                style={{ width: 16, height: 16, borderRadius: "50%", background: "rgba(124,58,237,.2)", border: "1px solid rgba(139,92,246,.4)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 9, fontWeight: 800, color: "#a78bfa", cursor: "default", userSelect: "none" }}
              >
                i
              </div>
              {tooltip && (
                <div style={{ position: "absolute", bottom: "calc(100% + 8px)", right: 0, width: 240, background: "#0a0c18", border: "1px solid rgba(124,58,237,.4)", borderRadius: 12, padding: "12px 14px", zIndex: 99, pointerEvents: "none", boxShadow: "0 12px 40px rgba(0,0,0,.7)" }}>
                  <div style={{ position: "absolute", bottom: -5, right: 5, width: 8, height: 8, background: "#0a0c18", border: "1px solid rgba(124,58,237,.4)", borderTop: "none", borderLeft: "none", rotate: "45deg" }} />
                  <div style={{ fontSize: 10.5, fontWeight: 700, color: "#c4b5fd", marginBottom: 7, display: "flex", alignItems: "center", gap: 5 }}>
                    <span>✦</span> How the AI picks this
                  </div>
                  <div style={{ fontSize: 11.5, color: "#94a3b8", lineHeight: 1.65, marginBottom: 8 }}>
                    This is your <b style={{ color: "#f1f5f9" }}>floor</b> — solvers compete blind and often beat it. Your actual fill is likely <b style={{ color: "#10b981" }}>higher</b>.
                  </div>
                  {suggestion.explanation && (
                    <div style={{ fontSize: 11, color: "#64748b", fontStyle: "italic", lineHeight: 1.5, marginBottom: 8, paddingLeft: 8, borderLeft: "2px solid rgba(124,58,237,.3)" }}>
                      {suggestion.explanation}
                    </div>
                  )}
                  <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                    <div style={{ width: 6, height: 6, borderRadius: "50%", background: confidenceColor, flexShrink: 0 }} />
                    <span style={{ fontSize: 10, color: confidenceColor, fontWeight: 600 }}>
                      {suggestion.confidence === "high"   ? "High confidence" :
                       suggestion.confidence === "medium" ? "Medium confidence" :
                                                            "Low confidence — new route"}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Amount + Use */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <div>
              <div style={{ fontSize: 22, fontWeight: 800, color: "#f1f5f9", letterSpacing: "-.03em", lineHeight: 1 }}>
                {suggestion.suggestion}
                <span style={{ fontSize: 13, fontWeight: 600, color: "#7c3aed", marginLeft: 6 }}>{toSymbol}</span>
              </div>
              <div style={{ fontSize: 10.5, color: "#94a3b8", marginTop: 4 }}>
                Solvers bid blind you may receive <span style={{ color: "#10b981", fontWeight: 600 }}>more than this</span>
              </div>
            </div>

            <button
              onClick={() => onUse(suggestion.suggestion!)}
              style={{ flexShrink: 0, padding: "9px 18px", borderRadius: 10, fontSize: 12.5, fontWeight: 700, cursor: "pointer", fontFamily: "Inter, sans-serif", background: "linear-gradient(135deg, #5b21b6, #0891b2)", border: "none", color: "#fff", boxShadow: "0 0 16px rgba(124,58,237,.4)", transition: "all .15s", letterSpacing: ".02em" }}
            >
              Use ↗
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function SwapCard({ connected, setPage, compact = false }: SwapCardProps) {
  const [fromDev, setFromDev] = useState<DevnetToken>(DEVNET_TOKENS[0]);
  const [toDev,   setToDev]   = useState<DevnetToken>(DEVNET_TOKENS[1]);

  // Display tokens (for price calc — TOKENS has prices, DevnetTokens have mints)
  const fromDisplay = TOKENS.find((t) => t.symbol === fromDev.symbol) ?? TOKENS[0];
  const toDisplay   = TOKENS.find((t) => t.symbol === toDev.symbol)   ?? TOKENS[1];

  const [fromAmt,    setFromAmt]    = useState("");
  const [toAmt,      setToAmt]      = useState("");
  const [minFill,    setMinFill]    = useState("");
  const [window_,    setWindow_]    = useState("30s");
  const [rot,        setRot]        = useState(0);
  const [focFrom,    setFocFrom]    = useState(false);
  const [privateMode, setPrivateMode] = useState(false);

  const [txState, setTxState] = useState<TxState>("idle");
  const [txSig,   setTxSig]   = useState<string | null>(null);
  const [errMsg,  setErrMsg]  = useState<string | null>(null);

  // When user clicks toggle while Umbra not ready, remember they want private mode on
  const pendingPrivateRef = useRef(false);

  // Auto-shield: after a private intent is submitted, watch for solver payout and shield it
  const [autoShieldState, setAutoShieldState] = useState<"idle" | "watching" | "shielding" | "done">("idle");
  const autoShieldMintRef  = useRef<string | null>(null);      // token we're waiting for
  const autoShieldDecRef   = useRef<number>(6);                 // decimals
  const autoShieldBaseline = useRef<bigint>(0n);                // balance before intent (to detect new tokens)
  const autoShieldTimer    = useRef<ReturnType<typeof setInterval> | null>(null);

  const [suggestion,  setSuggestion]  = useState<FillSuggestion | null>(null);
  const [suggLoading, setSuggLoading] = useState(false);
  const suggTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { connection } = useConnection();
  const anchorWallet   = useAnchorWallet();
  const { setVisible } = useWalletModal();
  const balances       = useTokenBalances();
  const livePrices     = useTokenPrices();
  const {
    status: umbraStatus,
    umbraAddress,
    init: umbraInit,
    derivedBalances,
    refreshDerived,
    shieldFromSwap,
    isShielding: umbraShielding,
  } = useUmbra();

  const umbraReady   = umbraStatus === "ready" && !!umbraAddress;
  const umbraActive  = privateMode && umbraReady;

  // Auto-enable private mode once Umbra finishes initializing (single-click flow)
  useEffect(() => {
    if (umbraStatus === "ready" && pendingPrivateRef.current) {
      pendingPrivateRef.current = false;
      setPrivateMode(true);
    }
  }, [umbraStatus]);

  // Auto-shield: poll derived ATA every 6s, shield immediately when tokens arrive
  useEffect(() => {
    if (autoShieldState !== "watching") return;
    const mint = autoShieldMintRef.current;
    if (!mint) return;

    autoShieldTimer.current = setInterval(async () => {
      await refreshDerived();
      const entry = derivedBalances.find(b => b.mint === mint);
      const newBal = entry?.raw ?? 0n;
      if (newBal > autoShieldBaseline.current) {
        // New tokens arrived from solver — shield immediately
        clearInterval(autoShieldTimer.current!);
        autoShieldTimer.current = null;
        setAutoShieldState("shielding");
        try {
          const delta = newBal - autoShieldBaseline.current;
          await shieldFromSwap(mint, autoShieldDecRef.current, delta);
          setAutoShieldState("done");
          setTimeout(() => setAutoShieldState("idle"), 5000);
        } catch (e) {
          console.error("[SwapCard] auto-shield failed:", e);
          setAutoShieldState("idle");
        }
      }
    }, 6_000);

    // Stop watching after 15 minutes (auction timeout)
    const timeout = setTimeout(() => {
      clearInterval(autoShieldTimer.current!);
      autoShieldTimer.current = null;
      setAutoShieldState("idle");
    }, 15 * 60 * 1000);

    return () => {
      clearInterval(autoShieldTimer.current!);
      clearTimeout(timeout);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoShieldState]);

  // ── AI fill suggestion — debounced 700ms after amount/token changes ──────────
  useEffect(() => {
    // Clear previous timer
    if (suggTimerRef.current) clearTimeout(suggTimerRef.current);

    // Need an amount to suggest anything meaningful
    if (!fromAmt || parseFloat(fromAmt) <= 0) {
      setSuggestion(null);
      setSuggLoading(false);
      return;
    }

    setSuggLoading(true);
    suggTimerRef.current = setTimeout(async () => {
      try {
        const result = await getSuggestedFill(
          connection,
          fromDev.mint.toBase58(),
          toDev.mint.toBase58(),
          fromDev.symbol,
          toDev.symbol,
          fromAmt,
        );
        setSuggestion(result);
      } catch {
        setSuggestion(null);
      } finally {
        setSuggLoading(false);
      }
    }, 700);

    return () => {
      if (suggTimerRef.current) clearTimeout(suggTimerRef.current);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromAmt, fromDev.mint, toDev.mint]);

  const calc = (v: string, ft: Token, tt: Token) => {
    if (!v || isNaN(Number(v))) { setToAmt(""); return; }
    const fromPrice = getTokenPrice(livePrices, ft.symbol);
    const toPrice   = getTokenPrice(livePrices, tt.symbol);
    setToAmt(((parseFloat(v) * fromPrice) / toPrice).toFixed(4));
  };

  // Recalculate estimated output whenever live prices refresh
  useEffect(() => { if (fromAmt) calc(fromAmt, fromDisplay, toDisplay); }, [livePrices]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleFrom = (v: string) => { setFromAmt(v); calc(v, fromDisplay, toDisplay); };

  const handleSwap = () => {
    const [nf, nt] = [toDev, fromDev];
    setFromDev(nf); setToDev(nt);
    setFromAmt(toAmt);
    const nfD = TOKENS.find((t) => t.symbol === nf.symbol) ?? TOKENS[0];
    const ntD = TOKENS.find((t) => t.symbol === nt.symbol) ?? TOKENS[1];
    calc(toAmt, nfD, ntD);
    setRot((r) => r + 180);
  };

  const handleSelectFrom = (t: Token) => {
    const dev = DEVNET_TOKENS.find((d) => d.symbol === t.symbol);
    if (dev) { setFromDev(dev); calc(fromAmt, t, toDisplay); }
  };

  const handleSelectTo = (t: Token) => {
    const dev = DEVNET_TOKENS.find((d) => d.symbol === t.symbol);
    if (dev) { setToDev(dev); calc(fromAmt, fromDisplay, t); }
  };

  const handleSubmit = useCallback(async () => {
    if (!connected || !anchorWallet) { setVisible(true); return; }
    if (!fromAmt || !minFill || txState !== "idle") return;

    setErrMsg(null);
    setTxSig(null);
    setTxState("encrypting");

    try {
      setTxState("signing");

      // In private mode, token_out goes to Umbra derived address instead of main wallet
      const recipient = umbraActive && umbraAddress
        ? new PublicKey(umbraAddress)
        : undefined;

      const result = await createIntent({
        connection,
        wallet:    anchorWallet,
        fromToken: fromDev,
        toToken:   toDev,
        amountIn:  fromAmt,
        minFill,
        windowKey: window_,
        recipient,
      });

      setTxState("confirming");
      setTxSig(result.signature);
      setTxState("done");

      // Private mode: start auto-shield monitor for incoming solver payout
      if (umbraActive) {
        const outMint = toDev.mint.toBase58();
        const baseline = derivedBalances.find(b => b.mint === outMint)?.raw ?? 0n;
        autoShieldMintRef.current  = outMint;
        autoShieldDecRef.current   = toDev.decimals;
        autoShieldBaseline.current = baseline;
        setAutoShieldState("watching");
      }

      setTimeout(() => { setTxState("idle"); setPage("intents"); }, 1800);
    } catch (e: any) {
      // "already been processed" = tx landed but confirmation RPC timed out — treat as success
      if (e?.message?.includes("already been processed")) {
        setTxState("done");
        setTimeout(() => { setTxState("idle"); setPage("intents"); }, 1800);
      } else {
        console.error("createIntent:", e);
        setErrMsg(e?.message ?? "Unknown error");
        setTxState("error");
        setTimeout(() => setTxState("idle"), 3000);
      }
    }
  }, [connected, anchorWallet, fromAmt, minFill, txState, connection, fromDev, toDev, window_, umbraActive, umbraAddress, setVisible, setPage]);

  const busy     = txState !== "idle" && txState !== "done" && txState !== "error";
  const ready    = Boolean(fromAmt && minFill);
  const pad      = compact ? "20px 18px" : "22px 20px";
  const fSize    = compact ? 28 : 32;
  const btnLabel = !connected ? "Connect Wallet to Swap" : STATE_LABEL[txState];

  return (
    <div className="card-glow" style={{ width: "100%", maxWidth: compact ? 420 : 456, borderRadius: 22, position: "relative" }}>
      <div style={{ position: "absolute", inset: -50, background: "radial-gradient(circle at 50% 40%,rgba(124,58,237,.14) 0%,transparent 60%)", pointerEvents: "none", zIndex: 0, borderRadius: 40 }} />
      <div className="glass-d" style={{ borderRadius: 22, padding: pad, position: "relative", zIndex: 1 }}>

        {/* Header */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: compact ? 16 : 18 }}>
          <span style={{ fontWeight: 700, fontSize: compact ? 14 : 15, color: "#f1f5f9" }}>Swap</span>
          <div style={{ display: "flex", alignItems: "center", gap: compact ? 7 : 9 }}>

            {/* Private toggle switch */}
            <div
              title={!umbraReady ? "Set up Umbra first (Privacy page)" : umbraActive ? "Disable private output" : "Enable private output"}
              onClick={() => {
                if (!umbraReady) {
                  pendingPrivateRef.current = true;
                  umbraInit();
                  return;
                }
                setPrivateMode((p) => !p);
              }}
              style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer", userSelect: "none" }}
            >
              <span style={{ fontSize: compact ? 10 : 10.5, fontWeight: 600, color: umbraActive ? "#34d399" : "#475569", transition: "color .2s" }}>
                Private
              </span>
              {/* Track */}
              <div style={{
                width: 36, height: 20, borderRadius: 10, position: "relative",
                background: umbraActive ? "#10b981" : "rgba(255,255,255,.1)",
                border: `1px solid ${umbraActive ? "rgba(16,185,129,.6)" : "rgba(255,255,255,.1)"}`,
                transition: "background .2s, border-color .2s", flexShrink: 0,
              }}>
                {/* Knob */}
                <div style={{
                  position: "absolute", top: 2,
                  left: umbraActive ? 16 : 2,
                  width: 14, height: 14, borderRadius: "50%",
                  background: "#fff",
                  boxShadow: "0 1px 3px rgba(0,0,0,.4)",
                  transition: "left .2s",
                  display: "flex", alignItems: "center", justifyContent: "center",
                  fontSize: 7,
                }}>
                  {umbraActive ? "🔒" : ""}
                </div>
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 5, background: "rgba(124,58,237,.1)", border: "1px solid rgba(124,58,237,.25)", borderRadius: compact ? 7 : 8, padding: compact ? "3px 8px" : "4px 9px" }}>
              <ILock s={compact ? 10 : 11} c="#a78bfa" />
              <span style={{ fontSize: compact ? 10.5 : 11, fontWeight: 600, color: "#a78bfa" }}>Sealed</span>
            </div>
          </div>
        </div>

        {/* Private mode banner */}
        {umbraActive && (
          <div style={{ marginBottom: compact ? 12 : 14, padding: "10px 13px", borderRadius: 11, background: "rgba(16,185,129,.07)", border: "1px solid rgba(16,185,129,.2)", display: "flex", alignItems: "flex-start", gap: 9 }}>
            <span style={{ fontSize: 15, flexShrink: 0 }}>🔒</span>
            <div>
              <div style={{ fontSize: 11.5, fontWeight: 700, color: "#34d399", marginBottom: 3 }}>Private Output Enabled</div>
              <div style={{ fontSize: 11, color: "#64748b", lineHeight: 1.5 }}>
                Token output goes directly to your Umbra private account —
                your main wallet never receives it.
                <span style={{ color: "#475569" }}> ({umbraAddress?.slice(0,6)}…{umbraAddress?.slice(-4)})</span>
              </div>
            </div>
          </div>
        )}

        {/* Prompt to set up Umbra if not ready */}
        {privateMode && !umbraReady && (
          <div style={{ marginBottom: compact ? 12 : 14, padding: "10px 13px", borderRadius: 11, background: "rgba(245,158,11,.07)", border: "1px solid rgba(245,158,11,.2)", display: "flex", alignItems: "center", gap: 9 }}>
            <span style={{ fontSize: 15, flexShrink: 0 }}>⚠</span>
            <div style={{ fontSize: 11, color: "#94a3b8", lineHeight: 1.5 }}>
              Private output requires Umbra setup.{" "}
              <button onClick={() => setPage("privacy")} style={{ background: "none", border: "none", color: "#f59e0b", cursor: "pointer", fontWeight: 600, fontSize: 11, padding: 0, textDecoration: "underline" }}>
                Set up now →
              </button>
            </div>
          </div>
        )}

        {/* From */}
        <div style={{ background: "rgba(6,9,18,.7)", border: `1px solid ${focFrom ? "rgba(124,58,237,.55)" : "rgba(255,255,255,.06)"}`, borderRadius: compact ? 13 : 14, padding: compact ? "13px 14px" : "14px 16px", transition: "border-color .25s" }}>
          <div style={{ fontSize: compact ? 11 : 11.5, fontWeight: 500, color: "#475569", marginBottom: compact ? 9 : 10, letterSpacing: ".04em" }}>You Send</div>
          <input className="ai" value={fromAmt} onChange={(e) => handleFrom(e.target.value)} placeholder="0" onFocus={() => setFocFrom(true)} onBlur={() => setFocFrom(false)} disabled={busy} style={{ fontSize: fSize, fontWeight: 700, lineHeight: 1, marginBottom: compact ? 9 : 10, opacity: fromAmt ? 1 : 0.3 }} />
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <TokenSelector token={fromDisplay} onSelect={handleSelectFrom} balances={balances} />
            <span style={{ fontSize: compact ? 11 : 11.5, color: "#475569", fontFamily: "JetBrains Mono, monospace" }}>
              Bal: {fmtBal(balances[fromDisplay.symbol] ?? fromDisplay.bal)}
            </span>
          </div>
        </div>

        {/* Swap arrow */}
        <div style={{ display: "flex", justifyContent: "center", position: "relative", zIndex: 2, margin: "-2px 0" }}>
          <button onClick={handleSwap} disabled={busy} style={{ width: compact ? 34 : 36, height: compact ? 34 : 36, borderRadius: "50%", background: "linear-gradient(135deg,#5b21b6,#7c3aed,#0891b2)", border: "3px solid #080B14", cursor: busy ? "not-allowed" : "pointer", display: "flex", alignItems: "center", justifyContent: "center", transition: "transform .38s cubic-bezier(.34,1.56,.64,1)", transform: `rotate(${rot}deg)`, boxShadow: "0 0 14px rgba(124,58,237,.4)" }}>
            <IArrow />
          </button>
        </div>

        {/* To */}
        <div style={{ background: "rgba(6,9,18,.7)", border: "1px solid rgba(255,255,255,.06)", borderRadius: compact ? 13 : 14, padding: compact ? "13px 14px" : "14px 16px", marginBottom: compact ? 12 : 14 }}>
          <div style={{ fontSize: compact ? 11 : 11.5, fontWeight: 500, color: "#475569", marginBottom: compact ? 9 : 10, letterSpacing: ".04em" }}>You Receive (min)</div>
          <input className="ai" value={toAmt} readOnly placeholder="0" style={{ fontSize: fSize, fontWeight: 700, lineHeight: 1, marginBottom: compact ? 9 : 10, opacity: toAmt ? 1 : 0.3 }} />
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <TokenSelector token={toDisplay} onSelect={handleSelectTo} align="right" balances={balances} />
          </div>
        </div>

        {/* Min fill */}
        <div style={{ marginTop: compact ? 12 : 14, padding: compact ? "12px 13px" : "13px 15px", background: "rgba(124,58,237,.06)", border: "1px solid rgba(124,58,237,.18)", borderRadius: compact ? 12 : 13 }}>
          {!compact && <div style={{ fontSize: 10.5, fontWeight: 600, color: "#475569", letterSpacing: ".08em", textTransform: "uppercase", marginBottom: 10 }}>Sealed Bid Settings</div>}
          <div style={{ display: "flex", alignItems: "center", gap: compact ? 9 : 10 }}>
            <span style={{ fontSize: compact ? 12.5 : 13, color: "#94a3b8", fontWeight: 500 }}>Min Fill</span>
            <input className="ai" value={minFill} onChange={(e) => setMinFill(e.target.value)} placeholder="0" disabled={busy} style={{ flex: 1, fontSize: compact ? 15 : 17, fontWeight: 600, textAlign: "right", background: "rgba(6,9,18,.55)", border: "1px solid rgba(255,255,255,.07)", borderRadius: compact ? 8 : 9, padding: compact ? "6px 10px" : "8px 12px" }} />
            <span style={{ color: "#94a3b8", fontSize: compact ? 12 : 13, fontWeight: 500, flexShrink: 0 }}>{toDev.symbol}</span>
          </div>
          {/* AI Agent suggestion */}
          {(suggLoading || suggestion?.suggestion) && (
            <AISuggestionPill
              loading={suggLoading}
              suggestion={suggestion}
              toSymbol={toDev.symbol}
              onUse={(v) => setMinFill(v)}
            />
          )}

          <div style={{ display: "flex", alignItems: "center", gap: 5, marginTop: 8 }}>
            <ILock s={10} />
            <span style={{ fontSize: 10.5, color: "#7c3aed" }}>Encrypted — solvers bid blind via Arcium MPC</span>
          </div>
        </div>

        {/* Arcium badge */}
        <div style={{ display: "flex", alignItems: "center", gap: compact ? 5 : 8, padding: compact ? "8px 11px" : "9px 12px", background: umbraActive ? "rgba(16,185,129,.04)" : "rgba(6,182,212,.04)", border: `1px solid ${umbraActive ? "rgba(16,185,129,.15)" : "rgba(6,182,212,.12)"}`, borderRadius: compact ? 9 : 10, margin: compact ? "10px 0 12px" : "12px 0 14px", transition: "all .2s" }}>
          <IShield s={compact ? 13 : 15} c={umbraActive ? "#34d399" : "#38bdf8"} />
          <span style={{ fontSize: compact ? 11 : 11.5, color: "#94a3b8" }}>
            {umbraActive
              ? <>Protected by <span style={{ color: "#34d399", fontWeight: 600 }}>Arcium MPC</span> · <span style={{ color: "#34d399", fontWeight: 600 }}>Umbra Privacy</span> · Output shielded</>
              : <>Protected by <span style={{ color: "#38bdf8", fontWeight: 600 }}>Arcium MPC</span> · Zero MEV · Private fills</>
            }
          </span>
        </div>

        {/* Auto-shield status banner */}
        {autoShieldState === "watching" && (
          <div style={{ marginBottom: 10, padding: "9px 12px", background: "rgba(16,185,129,.07)", border: "1px solid rgba(16,185,129,.2)", borderRadius: 10, fontSize: 11.5, color: "#6ee7b7", display: "flex", alignItems: "center", gap: 8 }}>
            <span className="spin" style={{ display: "inline-block", width: 10, height: 10, border: "2px solid rgba(16,185,129,.2)", borderTopColor: "#10b981", borderRadius: "50%", flexShrink: 0 }} />
            <span>Watching for solver payout… will auto-shield to ETA when received 🔒</span>
          </div>
        )}
        {autoShieldState === "shielding" && (
          <div style={{ marginBottom: 10, padding: "9px 12px", background: "rgba(167,139,250,.08)", border: "1px solid rgba(167,139,250,.25)", borderRadius: 10, fontSize: 11.5, color: "#c4b5fd", display: "flex", alignItems: "center", gap: 8 }}>
            <span className="spin" style={{ display: "inline-block", width: 10, height: 10, border: "2px solid rgba(167,139,250,.2)", borderTopColor: "#a78bfa", borderRadius: "50%", flexShrink: 0 }} />
            <span>Tokens received! Auto-shielding to ETA via Arcium MPC…</span>
          </div>
        )}
        {autoShieldState === "done" && (
          <div style={{ marginBottom: 10, padding: "9px 12px", background: "rgba(16,185,129,.08)", border: "1px solid rgba(16,185,129,.2)", borderRadius: 10, fontSize: 11.5, color: "#6ee7b7" }}>
            🔒 Tokens auto-shielded to ETA — balance is now private!
          </div>
        )}

        {/* Error */}
        {errMsg && (
          <div style={{ marginBottom: 10, padding: "9px 12px", background: "rgba(239,68,68,.08)", border: "1px solid rgba(239,68,68,.2)", borderRadius: 10, fontSize: 12, color: "#fca5a5" }}>{errMsg}</div>
        )}

        {/* Success */}
        {txSig && txState === "done" && (
          <div style={{ marginBottom: 10, padding: "9px 12px", background: "rgba(16,185,129,.08)", border: "1px solid rgba(16,185,129,.2)", borderRadius: 10, fontSize: 12, color: "#6ee7b7", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span>Intent submitted ✓</span>
            <a href={`https://explorer.solana.com/tx/${txSig}?cluster=devnet`} target="_blank" rel="noreferrer" style={{ color: "#34d399", textDecoration: "underline", fontSize: 11 }}>View tx ↗</a>
          </div>
        )}

        {/* CTA */}
        <button
          onClick={handleSubmit}
          disabled={busy || (connected && !ready)}
          className="btn-p"
          style={{ width: "100%", padding: compact ? "13px" : "14px", borderRadius: compact ? 12 : 13, fontSize: compact ? 14 : 14.5, opacity: (!connected || ready) ? 1 : 0.45, cursor: busy ? "wait" : (!connected || ready) ? "pointer" : "not-allowed" }}
        >
          {busy && <span style={{ marginRight: 8 }}>⟳</span>}
          {btnLabel}
        </button>

      </div>
    </div>
  );
}
