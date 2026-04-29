"use client";

import { useState, useCallback } from "react";
import { useConnection, useAnchorWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { ILock, IShield, IArrow } from "./Icons";
import TokenSelector from "./TokenSelector";
import { TOKENS, Token } from "@/lib/data";
import { DEVNET_TOKENS, DevnetToken } from "@/lib/tokens";
import { createIntent } from "@/lib/programClient";
import { useTokenBalances, fmtBal } from "@/lib/useTokenBalances";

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

export default function SwapCard({ connected, setPage, compact = false }: SwapCardProps) {
  const [fromDev, setFromDev] = useState<DevnetToken>(DEVNET_TOKENS[0]);
  const [toDev,   setToDev]   = useState<DevnetToken>(DEVNET_TOKENS[1]);

  // Display tokens (for price calc — TOKENS has prices, DevnetTokens have mints)
  const fromDisplay = TOKENS.find((t) => t.symbol === fromDev.symbol) ?? TOKENS[0];
  const toDisplay   = TOKENS.find((t) => t.symbol === toDev.symbol)   ?? TOKENS[1];

  const [fromAmt, setFromAmt] = useState("");
  const [toAmt,   setToAmt]   = useState("");
  const [minFill, setMinFill] = useState("");
  const [window_, setWindow_] = useState("30s");
  const [rot,     setRot]     = useState(0);
  const [focFrom, setFocFrom] = useState(false);

  const [txState, setTxState] = useState<TxState>("idle");
  const [txSig,   setTxSig]   = useState<string | null>(null);
  const [errMsg,  setErrMsg]  = useState<string | null>(null);

  const { connection } = useConnection();
  const anchorWallet   = useAnchorWallet();
  const { setVisible } = useWalletModal();
  const balances       = useTokenBalances();

  const calc = (v: string, ft: Token, tt: Token) => {
    if (!v || isNaN(Number(v))) { setToAmt(""); return; }
    setToAmt(((parseFloat(v) * ft.price) / tt.price).toFixed(4));
  };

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
      const result = await createIntent({
        connection,
        wallet:    anchorWallet,
        fromToken: fromDev,
        toToken:   toDev,
        amountIn:  fromAmt,
        minFill,
        windowKey: window_,
      });

      setTxState("confirming");
      setTxSig(result.signature);
      setTxState("done");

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
  }, [connected, anchorWallet, fromAmt, minFill, txState, connection, fromDev, toDev, window_, setVisible, setPage]);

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
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{ display: "flex", gap: compact ? 4 : 5 }}>
              {["15s", "30s", "60s"].map((w) => (
                <button key={w} onClick={() => setWindow_(w)} style={{ padding: compact ? "3px 9px" : "4px 10px", borderRadius: compact ? 6 : 7, fontSize: compact ? 11 : 11.5, fontWeight: 600, cursor: "pointer", fontFamily: "Inter, sans-serif", border: window_ === w ? "1px solid rgba(124,58,237,.55)" : "1px solid rgba(255,255,255,.06)", background: window_ === w ? "rgba(124,58,237,.18)" : "transparent", color: window_ === w ? "#c4b5fd" : "#475569", transition: "all .15s" }}>
                  {w}
                </button>
              ))}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 5, background: "rgba(124,58,237,.1)", border: "1px solid rgba(124,58,237,.25)", borderRadius: compact ? 7 : 8, padding: compact ? "3px 8px" : "4px 9px" }}>
              <ILock s={compact ? 10 : 11} c="#a78bfa" />
              <span style={{ fontSize: compact ? 10.5 : 11, fontWeight: 600, color: "#a78bfa" }}>Sealed</span>
            </div>
          </div>
        </div>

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
          <div style={{ display: "flex", alignItems: "center", gap: 5, marginTop: 8 }}>
            <ILock s={10} />
            <span style={{ fontSize: 10.5, color: "#7c3aed" }}>Encrypted — solvers bid blind via Arcium MPC</span>
          </div>
        </div>

        {/* Arcium badge */}
        <div style={{ display: "flex", alignItems: "center", gap: compact ? 5 : 8, padding: compact ? "8px 11px" : "9px 12px", background: "rgba(6,182,212,.04)", border: "1px solid rgba(6,182,212,.12)", borderRadius: compact ? 9 : 10, margin: compact ? "10px 0 12px" : "12px 0 14px" }}>
          <IShield s={compact ? 13 : 15} c="#38bdf8" />
          <span style={{ fontSize: compact ? 11 : 11.5, color: "#94a3b8" }}>Protected by <span style={{ color: "#38bdf8", fontWeight: 600 }}>Arcium MPC</span> · Zero MEV · Private fills</span>
        </div>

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
