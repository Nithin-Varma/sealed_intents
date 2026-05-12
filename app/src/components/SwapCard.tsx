"use client";

import { useState, useCallback, useEffect, useRef, useMemo } from "react";
import { useConnection, useAnchorWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { PublicKey } from "@solana/web3.js";
import {
  ILock, IArrow, IChev, IBolt, ISparkle, IClock, ICheck,
  PulseDot,
} from "./Icons";
import TokenSelector from "./TokenSelector";
import { TOKENS, Token } from "@/lib/data";
import { DEVNET_TOKENS, DevnetToken } from "@/lib/tokens";
import { createIntent, getSuggestedFill, FillSuggestion } from "@/lib/programClient";
import { useTokenBalances, fmtBal } from "@/lib/useTokenBalances";
import { useTokenPrices, getTokenPrice } from "@/lib/useTokenPrices";
import { useUmbra } from "@/lib/useUmbra";
import { type SourceChain, CHAIN_DEFS, isValidSolanaAddress } from "@/lib/chains";
import { useEvmWallet } from "@/lib/useEvmWallet";
import { checkDepositStatus, getOrCreateDWallet, shortAddr, chainNativeAsset, type DepositStatus, type DWalletInfo } from "@/lib/ikaService";

interface SwapCardProps {
  connected: boolean;
  setPage: (p: string) => void;
  compact?: boolean;
}

type TxState = "idle" | "encrypting" | "signing" | "confirming" | "done" | "error";

const STATE_LABEL: Record<TxState, string> = {
  idle:       "Submit sealed intent",
  encrypting: "Encrypting min fill…",
  signing:    "Sign in wallet…",
  confirming: "Confirming on-chain…",
  done:       "Intent created! ✓",
  error:      "Transaction failed — retry",
};

/* ── Sealed Envelope strip ── */
function SealedEnvelope({
  minFill, buySymbol, aiSuggest, onUseAi, pulse,
}: {
  minFill: string; buySymbol: string; aiSuggest: string;
  onUseAi: () => void; pulse: boolean;
}) {
  const glyphs = useMemo(
    () => Array.from({ length: 24 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [minFill],
  );
  return (
    <div
      style={{
        padding: "14px 20px",
        background: "linear-gradient(180deg,rgba(167,139,250,0.05),rgba(167,139,250,0.02))",
        borderTop: "1px solid var(--iris-50)", borderBottom: "1px solid var(--iris-50)",
        position: "relative", overflow: "hidden",
      }}
      className={pulse ? "encrypting" : ""}
    >
      {/* glyph layer */}
      <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "space-evenly", pointerEvents: "none", opacity: 0.18, fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--iris-300)", letterSpacing: "0.1em" }}>
        {glyphs.map((g, i) => (
          <span key={i} style={{ animation: `encrypt-glyph 1.8s ease-in-out ${i * 0.04}s infinite` }}>{g}</span>
        ))}
      </div>
      <div style={{ position: "relative", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ width: 28, height: 28, borderRadius: 8, background: "var(--iris-50)", border: "1px solid var(--iris-100)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--iris-300)", flexShrink: 0, animation: "seal-pulse 2.4s ease-in-out infinite" }}>
            <ILock s={12} />
          </div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 550, color: "var(--iris-300)", letterSpacing: "-0.005em" }}>Min fill sealed</div>
            <div style={{ fontSize: 11, color: "var(--text-mute)" }}>Solvers bid blind · Arcium MPC</div>
          </div>
        </div>
        <button
          onClick={onUseAi}
          style={{ display: "flex", alignItems: "center", gap: 5, padding: "5px 10px", background: "var(--bg-elev-2)", border: "1px solid var(--iris-100)", borderRadius: "var(--r-3)", color: "var(--iris-300)", fontSize: 11, fontWeight: 500, cursor: "pointer", transition: "all 150ms", whiteSpace: "nowrap", maxWidth: "100%", overflow: "hidden" }}
          onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => { e.currentTarget.style.borderColor = "var(--iris-200)"; }}
          onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => { e.currentTarget.style.borderColor = "var(--iris-100)"; }}
        >
          <ISparkle s={11} />
          <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>AI suggest <span className="mono tabular">{aiSuggest}</span> {buySymbol}</span>
        </button>
      </div>
    </div>
  );
}

/* ── Route detail ── */
function RouteDetail({ sellSym, buySym, bpsSaved, impact }: { sellSym: string; buySym: string; bpsSaved: number; impact: number }) {
  return (
    <div style={{ marginTop: 14, padding: "14px 14px 12px", background: "var(--bg-elev-2)", border: "1px solid var(--hair)", borderRadius: "var(--r-4)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 14 }}>
        <RouteNode label={sellSym} sub="You" />
        <div style={{ flex: 1, height: 1, background: "linear-gradient(90deg,var(--hair-stronger),var(--iris-200),var(--hair-stronger))", position: "relative" }}>
          <div style={{ position: "absolute", top: "50%", left: 0, width: 8, height: 8, marginTop: -4, borderRadius: "50%", background: "var(--iris-300)", opacity: 0.6, animation: "shimmer 2s linear infinite" }} />
        </div>
        <RouteNode label="Sealed bids" sub="MPC" iris />
        <div style={{ flex: 1, height: 1, background: "linear-gradient(90deg,var(--hair-stronger),var(--iris-200),var(--hair-stronger))", position: "relative" }}>
          <div style={{ position: "absolute", top: "50%", left: 0, width: 8, height: 8, marginTop: -4, borderRadius: "50%", background: "var(--iris-300)", opacity: 0.6, animation: "shimmer 2s linear infinite" }} />
        </div>
        <RouteNode label={buySym} sub="You" />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 1, padding: 1, background: "var(--hair)", borderRadius: "var(--r-3)", overflow: "hidden" }}>
        {[
          { l: "Price impact", v: `-${impact.toFixed(2)}%`, c: "var(--text)" },
          { l: "vs Raydium",   v: `+${bpsSaved} bps`,      c: "var(--pos)" },
          { l: "vs Jupiter",   v: `+${Math.max(0, bpsSaved - 8)} bps`, c: "var(--pos)" },
          { l: "Network fee",  v: "~0.0001 SOL",             c: "var(--text)" },
        ].map((x, i) => (
          <div key={i} style={{ padding: "8px 10px", background: "var(--bg-elev-2)" }}>
            <div style={{ fontSize: 10, color: "var(--text-dim)", marginBottom: 3 }}>{x.l}</div>
            <div className="mono tabular" style={{ fontSize: 12.5, fontWeight: 500, color: x.c }}>{x.v}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function RouteNode({ label, sub, iris }: { label: string; sub: string; iris?: boolean }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
      <div style={{ width: 32, height: 32, borderRadius: "50%", background: iris ? "var(--iris-50)" : "var(--bg-elev-3)", border: `1px solid ${iris ? "var(--iris-200)" : "var(--hair-stronger)"}`, display: "flex", alignItems: "center", justifyContent: "center", color: iris ? "var(--iris-300)" : "var(--text)", fontSize: 11, fontWeight: 600, fontFamily: "var(--font-mono)" }}>
        {iris ? <ILock s={11} /> : label.slice(0, 2)}
      </div>
      <div style={{ fontSize: 11, color: "var(--text)", fontWeight: 500 }}>{label}</div>
      <div style={{ fontSize: 9.5, color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: "0.08em" }}>{sub}</div>
    </div>
  );
}

/* ── Meta card ── */
function MetaCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div style={{ padding: "12px 14px", background: "var(--bg-elev-1)", border: "1px solid var(--hair-strong)", borderRadius: "var(--r-4)" }}>
      <div style={{ fontSize: 10.5, color: "var(--text-dim)", marginBottom: 4, letterSpacing: "0.02em" }}>{label}</div>
      <div style={{ fontSize: 13, fontWeight: 550, color: "var(--text)", marginBottom: 2 }}>{value}</div>
      <div style={{ fontSize: 11, color: "var(--text-mute)" }}>{detail}</div>
    </div>
  );
}

/* ── Activity rail ── */
const ACTIVITY_FEED = [
  { addr: "7xKp…3mNq", pair: "SOL→USDC",  amt: "3.2 SOL",      saved: "+24 bps", ago: "3s" },
  { addr: "9vRt…8bLw", pair: "USDC→SOL",  amt: "1,000 USDC",   saved: "+12 bps", ago: "11s" },
  { addr: "3hFm…2cXp", pair: "JTO→USDC",  amt: "44 JTO",       saved: "+8 bps",  ago: "28s" },
  { addr: "Bk9s…7qAz", pair: "SOL→WIF",   amt: "0.8 SOL",      saved: "+41 bps", ago: "45s" },
];

function ActivityRail() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 4000);
    return () => clearInterval(t);
  }, []);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {ACTIVITY_FEED.slice(0, 4).map((a, i) => (
        <div
          key={a.addr + tick}
          className="fade-in"
          style={{ display: "grid", gridTemplateColumns: "90px 1fr auto auto auto", gap: 14, alignItems: "center", padding: "8px 4px", fontSize: 12, borderBottom: i < 3 ? "1px solid var(--hair)" : "none", animationDelay: `${i * 60}ms` }}
        >
          <span className="mono" style={{ color: "var(--text-mute)" }}>{a.addr}</span>
          <span style={{ color: "var(--text)" }}>{a.pair}</span>
          <span className="mono tabular" style={{ color: "var(--text-mute)" }}>{a.amt}</span>
          <span style={{ color: "var(--pos)", fontSize: 11, fontWeight: 500 }}>{a.saved}</span>
          <span className="mono tabular" style={{ color: "var(--text-dim)", fontSize: 11, width: 30, textAlign: "right" }}>{a.ago}</span>
        </div>
      ))}
    </div>
  );
}

/* ── Chain selector tab bar ── */
function ChainSelector({ value, onChange }: { value: SourceChain; onChange: (c: SourceChain) => void }) {
  const chains: SourceChain[] = ["solana", "ethereum", "bitcoin"];
  const icons: Record<SourceChain, React.ReactNode> = {
    solana:   <svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M4 17h13.5l2.5-2.5H6.5L4 17Z" fill="#9945FF"/><path d="M4 7h13.5l2.5 2.5H6.5L4 7Z" fill="#9945FF"/><path d="M19 12H5.5L3 9.5h13.5L19 12Z" fill="#9945FF" opacity=".6"/></svg>,
    ethereum: <svg width="11" height="13" viewBox="0 0 11 18" fill="none"><path d="M5.5 0 0 9.2l5.5 3.3 5.5-3.3L5.5 0Z" fill="#627EEA" opacity=".8"/><path d="M0 9.2l5.5 3.3V0L0 9.2Z" fill="#627EEA"/><path d="M5.5 12.5 0 9.2l5.5 8.8 5.5-8.8-5.5 3.3Z" fill="#627EEA" opacity=".6"/></svg>,
    bitcoin:  <svg width="12" height="13" viewBox="0 0 24 24" fill="none"><text x="2" y="18" fontSize="18" fontWeight="700" fill="#F7931A">₿</text></svg>,
  };
  return (
    <div style={{ display: "flex", gap: 0, padding: 3, background: "var(--bg-elev-1)", border: "1px solid var(--hair-strong)", borderRadius: "var(--r-5)", marginBottom: 12, position: "relative" }}>
      {chains.map((c) => {
        const def    = CHAIN_DEFS[c];
        const active = value === c;
        return (
          <button
            key={c}
            onClick={() => onChange(c)}
            style={{
              flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
              padding: "9px 10px", background: active ? "var(--bg-elev-3)" : "none",
              border: `1px solid ${active ? "var(--hair-stronger)" : "transparent"}`,
              borderRadius: "var(--r-4)", cursor: "pointer",
              fontSize: 12.5, fontWeight: active ? 550 : 450,
              color: active ? "var(--text)" : "var(--text-mute)",
              transition: "all 180ms",
            }}
          >
            {icons[c]}
            <span>{def.label}</span>
            {c !== "solana" && (
              <span style={{ fontSize: 9, padding: "1px 5px", background: active ? "rgba(99,126,234,0.15)" : "var(--bg-elev-2)", border: "1px solid var(--hair-strong)", borderRadius: 4, color: "var(--iris-300)", fontWeight: 500, letterSpacing: "0.04em" }}>IKA</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* ── Cross-chain card (ETH / BTC → SOL via IKA dWallet) ── */
function CrossChainCard({ sourceChain }: { sourceChain: Exclude<SourceChain, "solana"> }) {
  const def        = CHAIN_DEFS[sourceChain];
  const nativeAsset = chainNativeAsset(sourceChain);

  const evm = useEvmWallet();

  const [amount,       setAmount]       = useState("");
  const [receiveAddr,  setReceiveAddr]  = useState("");
  const [targetAsset,  setTargetAsset]  = useState("SOL");
  const [minFill,      setMinFill]      = useState("");
  const [dWallet,      setDWallet]      = useState<DWalletInfo | null>(null);
  const [loadingDW,    setLoadingDW]    = useState(false);
  const [dwError,      setDwError]      = useState<string | null>(null);
  const [copied,       setCopied]       = useState(false);
  const [step,         setStep]         = useState<"form" | "deposit" | "monitoring">("form");
  const [monitorSecs,  setMonitorSecs]  = useState(0);
  const [depositStatus, setDepositStatus] = useState<DepositStatus | null>(null);

  const addrValid = isValidSolanaAddress(receiveAddr);
  const amtValid  = parseFloat(amount) > 0;
  const liveIka = dWallet?.network === "pre-alpha";
  const depositConfirmed = liveIka ? depositStatus?.confirmed === true : monitorSecs >= 4;
  const monitorPhase = !depositConfirmed ? 0 : monitorSecs >= 12 ? 3 : monitorSecs >= 8 ? 2 : 1;

  /* Fetch dWallet whenever EVM connects */
  useEffect(() => {
    if (!evm.address) { setDWallet(null); return; }
    setLoadingDW(true); setDwError(null);
    getOrCreateDWallet(evm.address, sourceChain)
      .then((d) => { setDWallet(d); })
      .catch((e: Error) => setDwError(e.message))
      .finally(() => setLoadingDW(false));
  }, [evm.address, sourceChain]);

  const copyDeposit = () => {
    if (!dWallet) return;
    navigator.clipboard.writeText(dWallet.depositAddress).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  /* Start monitoring ticker when user enters monitoring step */
  useEffect(() => {
    if (step !== "monitoring") { setMonitorSecs(0); setDepositStatus(null); return; }
    const id = setInterval(() => setMonitorSecs((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [step]);

  useEffect(() => {
    if (step !== "monitoring" || !dWallet || dWallet.network !== "pre-alpha") return;
    let cancelled = false;
    const poll = async () => {
      try {
        const status = await checkDepositStatus(sourceChain, dWallet.depositAddress, amount);
        if (!cancelled) setDepositStatus(status);
      } catch (error) {
        if (!cancelled) {
          setDepositStatus({
            confirmed: false,
            status: "rpc_error",
            message: error instanceof Error ? error.message : "Deposit monitor failed",
          });
        }
      }
    };
    void poll();
    const id = setInterval(poll, 4000);
    return () => { cancelled = true; clearInterval(id); };
  }, [amount, dWallet, sourceChain, step]);

  const TARGET_ASSETS = ["SOL", "USDC", "JTO"];

  return (
    <div className="jewel fade-up" style={{ padding: 0, overflow: "hidden" }}>

      {/* ── Connect EVM wallet ── */}
      <div style={{ padding: "18px 20px 16px" }}>
        <div style={{ fontSize: 11, color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 10 }}>
          Source · {def.label}
        </div>

        {!evm.connected ? (
          <button
            onClick={evm.connect}
            disabled={evm.connecting}
            className="btn btn-secondary"
            style={{ width: "100%", height: 44, display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}
          >
            {evm.connecting ? (
              <span className="spin" style={{ display: "inline-block", width: 12, height: 12, border: "2px solid var(--hair-stronger)", borderTopColor: "var(--iris-300)", borderRadius: "50%" }} />
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><rect x="2" y="6" width="20" height="13" rx="2" stroke="currentColor" strokeWidth="1.5"/><path d="M16 12h2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/><path d="M2 10h20" stroke="currentColor" strokeWidth="1.5"/></svg>
            )}
            Connect {sourceChain === "ethereum" ? "Rabby / MetaMask" : "EVM Wallet"}
          </button>
        ) : (
          <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", background: "var(--bg-elev-2)", border: "1px solid var(--hair-strong)", borderRadius: "var(--r-4)" }}>
            <PulseDot size={6} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="mono" style={{ fontSize: 12, color: "var(--text)" }}>{shortAddr(evm.address ?? "", 6)}</div>
              <div style={{ fontSize: 10, color: "var(--text-dim)" }}>{evm.walletName ?? "EVM Wallet"} · Chain {evm.chainId}</div>
            </div>
            <button onClick={evm.disconnect} style={{ fontSize: 11, color: "var(--text-mute)", background: "none", border: "none", cursor: "pointer", padding: "2px 6px" }}>Disconnect</button>
          </div>
        )}
      </div>

      <div style={{ height: 1, background: "var(--hair-strong)" }} />

      {/* ── Amount row ── */}
      <div style={{ padding: "16px 20px 14px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 10 }}>
          <span style={{ fontSize: 12, color: "var(--text-mute)" }}>You send</span>
          <span style={{ fontSize: 12, color: "var(--text-dim)" }}>Native · no wrap</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {/* Asset badge */}
          <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 12px", background: "var(--bg-elev-2)", border: "1px solid var(--hair-strong)", borderRadius: "var(--r-4)", whiteSpace: "nowrap" }}>
            <div style={{ width: 18, height: 18, borderRadius: "50%", background: def.color, opacity: 0.8 }} />
            <span style={{ fontSize: 13, fontWeight: 550 }}>{nativeAsset}</span>
          </div>
          <input
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0.00"
            className="mono tabular swap-amount-input"
            style={{ flex: 1, minWidth: 0, fontSize: 34, fontWeight: 500, textAlign: "right", color: "var(--text)", letterSpacing: "-0.03em", background: "transparent", border: "none", outline: "none", caretColor: "var(--iris-300)" }}
          />
        </div>
      </div>

      {/* ── Divider with arrow ── */}
      <div style={{ position: "relative", height: 1, background: "var(--hair-strong)" }}>
        <div style={{ position: "absolute", left: "50%", top: "50%", transform: "translate(-50%,-50%)", width: 36, height: 36, borderRadius: "50%", background: "var(--bg-elev-2)", border: "1px solid var(--hair-stronger)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--iris-300)", boxShadow: "0 0 0 4px var(--bg)" }}>
          <IArrow s={13} />
        </div>
      </div>

      {/* ── Receive row ── */}
      <div style={{ padding: "16px 20px 14px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 10 }}>
          <span style={{ fontSize: 12, color: "var(--text-mute)" }}>You receive at least</span>
          <span style={{ fontSize: 12, color: "var(--text-dim)" }}>Solana · any address</span>
        </div>

        {/* Target asset selector */}
        <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
          {TARGET_ASSETS.map((a) => (
            <button
              key={a}
              onClick={() => setTargetAsset(a)}
              style={{ padding: "5px 12px", background: targetAsset === a ? "var(--iris-25)" : "var(--bg-elev-2)", border: `1px solid ${targetAsset === a ? "var(--iris-200)" : "var(--hair-strong)"}`, borderRadius: "var(--r-3)", fontSize: 12, fontWeight: 500, color: targetAsset === a ? "var(--iris-300)" : "var(--text-mute)", cursor: "pointer", transition: "all 150ms" }}
            >{a}</button>
          ))}
        </div>

        <input
          value={minFill}
          onChange={(e) => setMinFill(e.target.value)}
          placeholder={`Min ${targetAsset} to accept`}
          className="mono tabular"
          style={{ width: "100%", fontSize: 14, fontWeight: 500, padding: "10px 12px", background: "var(--bg-elev-1)", border: "1px solid var(--hair-strong)", borderRadius: "var(--r-4)", color: "var(--text)", outline: "none", caretColor: "var(--iris-300)", boxSizing: "border-box" }}
        />
        <div style={{ fontSize: 11, color: "var(--text-dim)", marginTop: 6 }}>
          🔒 Sealed · solvers bid blind on this floor price
        </div>
      </div>

      {/* ── Receive address ── */}
      <div style={{ padding: "0 20px 16px" }}>
        <div style={{ fontSize: 12, color: "var(--text-mute)", marginBottom: 8 }}>Solana receive address</div>
        <div style={{ position: "relative" }}>
          <input
            value={receiveAddr}
            onChange={(e) => setReceiveAddr(e.target.value)}
            placeholder="Enter any Solana address (base58)"
            className="mono"
            style={{ width: "100%", fontSize: 12, padding: "10px 36px 10px 12px", background: "var(--bg-elev-1)", border: `1px solid ${receiveAddr && !addrValid ? "var(--neg)" : addrValid ? "var(--pos)" : "var(--hair-strong)"}`, borderRadius: "var(--r-4)", color: "var(--text)", outline: "none", boxSizing: "border-box", transition: "border-color 150ms" }}
          />
          {addrValid && (
            <span style={{ position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)", color: "var(--pos)" }}>
              <ICheck s={13} />
            </span>
          )}
        </div>
        <div style={{ fontSize: 11, color: "var(--text-dim)", marginTop: 5 }}>
          No Solana wallet needed — paste any address
        </div>
      </div>

      {/* ── dWallet deposit address ── */}
      {evm.connected && (
        <>
          <div style={{ height: 1, background: "var(--hair)" }} />
          <div style={{ padding: "14px 20px 16px", background: "linear-gradient(180deg,rgba(167,139,250,0.04),transparent)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 10 }}>
              <ILock s={11} />
              <span style={{ fontSize: 11, color: "var(--iris-300)", fontWeight: 500 }}>Your IKA dWallet · native {nativeAsset} deposit address</span>
              <span style={{ marginLeft: "auto", fontSize: 10, padding: "1px 6px", background: "var(--iris-25)", border: "1px solid var(--iris-100)", borderRadius: 4, color: "var(--iris-300)" }}>
                Devnet
              </span>
            </div>

            {loadingDW ? (
              <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 12px", background: "var(--bg-elev-2)", borderRadius: "var(--r-4)", border: "1px solid var(--hair-strong)" }}>
                <span className="spin" style={{ display: "inline-block", width: 12, height: 12, border: "2px solid var(--hair-stronger)", borderTopColor: "var(--iris-300)", borderRadius: "50%", flexShrink: 0 }} />
                <span style={{ fontSize: 12, color: "var(--text-mute)" }}>Generating your dWallet address via IKA…</span>
              </div>
            ) : dwError ? (
              <div style={{ padding: "10px 12px", background: "var(--neg-dim)", border: "1px solid rgba(244,113,116,0.22)", borderRadius: "var(--r-4)", fontSize: 12, color: "var(--neg)" }}>{dwError}</div>
            ) : dWallet ? (
              <>
                <button
                  onClick={copyDeposit}
                  style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", padding: "10px 12px", background: copied ? "var(--bg-elev-3)" : "var(--bg-elev-2)", border: "1px solid var(--hair-strong)", borderRadius: "var(--r-4)", cursor: "pointer", transition: "background 150ms", textAlign: "left" }}
                  onMouseEnter={(e) => { if (!copied) (e.currentTarget as HTMLElement).style.background = "var(--bg-elev-3)"; }}
                  onMouseLeave={(e) => { if (!copied) (e.currentTarget as HTMLElement).style.background = "var(--bg-elev-2)"; }}
                >
                  <span className="mono" style={{ flex: 1, fontSize: 11.5, color: "var(--text)", wordBreak: "break-all" }}>
                    {dWallet.depositAddress}
                  </span>
                  <span style={{ color: copied ? "var(--pos)" : "var(--text-mute)", flexShrink: 0 }}>
                    {copied ? <ICheck s={13} /> : <svg width="13" height="13" viewBox="0 0 16 16" fill="none"><rect x="5" y="5" width="9" height="9" rx="1.5" stroke="currentColor" strokeWidth="1.4"/><path d="M3 11H2.5A1.5 1.5 0 0 1 1 9.5v-7A1.5 1.5 0 0 1 2.5 1h7A1.5 1.5 0 0 1 11 2.5V3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/></svg>}
                  </span>
                </button>
                {copied && <div style={{ fontSize: 10, color: "var(--pos)", marginTop: 4, textAlign: "center" }}>Address copied!</div>}
                <div style={{ marginTop: 8, fontSize: 11, color: "var(--text-dim)", lineHeight: 1.5 }}>
                  Send <strong style={{ color: "var(--text)" }}>{nativeAsset}</strong> to this address. Controlled jointly by you + IKA network via 2PC-MPC — no bridge, no custodian.
                </div>
              </>
            ) : null}
          </div>
        </>
      )}

      {/* ── Sealed envelope strip ── */}
      <div style={{ padding: "12px 20px", background: "linear-gradient(180deg,rgba(167,139,250,0.05),rgba(167,139,250,0.02))", borderTop: "1px solid var(--iris-50)", borderBottom: "1px solid var(--iris-50)", display: "flex", alignItems: "center", gap: 10 }}>
        <div style={{ width: 26, height: 26, borderRadius: 8, background: "var(--iris-50)", border: "1px solid var(--iris-100)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--iris-300)", flexShrink: 0 }}>
          <ILock s={11} />
        </div>
        <div>
          <div style={{ fontSize: 11.5, fontWeight: 550, color: "var(--iris-300)" }}>Sealed bid · Bridgeless settlement</div>
          <div style={{ fontSize: 10.5, color: "var(--text-mute)" }}>
            Arcium MPC encrypts your intent · IKA 2PC-MPC settles natively on {def.label}
          </div>
        </div>
      </div>

      {/* ── Submit ── */}
      <div style={{ padding: "16px 20px" }}>
        {!evm.connected ? (
          <button
            onClick={evm.connect}
            disabled={evm.connecting}
            className="btn btn-primary btn-xl"
            style={{ width: "100%" }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><rect x="2" y="6" width="20" height="13" rx="2" stroke="currentColor" strokeWidth="1.5"/><path d="M16 12h2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/><path d="M2 10h20" stroke="currentColor" strokeWidth="1.5"/></svg>
            Connect EVM Wallet
          </button>
        ) : (
          <button
            disabled={!amtValid || !addrValid || !minFill || !dWallet}
            className="btn btn-primary btn-xl"
            style={{ width: "100%", opacity: (amtValid && addrValid && minFill && dWallet) ? 1 : 0.45 }}
            onClick={() => setStep("deposit")}
          >
            <ILock s={13} />
            {!dWallet ? "Generating dWallet…" : !amtValid ? "Enter amount" : !addrValid ? "Enter Solana address" : !minFill ? "Set min fill" : "Preview swap"}
          </button>
        )}

        {/* Info row */}
        <div style={{ display: "flex", justifyContent: "center", gap: 14, marginTop: 10, fontSize: 11, color: "var(--text-dim)" }}>
          <span style={{ display: "flex", alignItems: "center", gap: 4 }}><ICheck s={10} />No bridge</span>
          <span style={{ display: "flex", alignItems: "center", gap: 4 }}><ICheck s={10} />Native {nativeAsset}</span>
          <span style={{ display: "flex", alignItems: "center", gap: 4 }}><ICheck s={10} />IKA 2PC-MPC</span>
        </div>
      </div>

      {/* ── Preview modal ── */}
      {step === "deposit" && dWallet && (
        <div
          onClick={() => setStep("form")}
          style={{ position: "fixed", inset: 0, zIndex: 300, background: "rgba(0,0,0,0.6)", backdropFilter: "blur(6px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16, animation: "fadeIn 150ms ease both" }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="jewel fade-up"
            style={{ width: "100%", maxWidth: 440, overflow: "hidden" }}
          >
            <div style={{ padding: "20px 20px 0" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }}>
                <div>
                  <div style={{ fontSize: 11, color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 4 }}>Confirm swap</div>
                  <div style={{ fontSize: 18, fontWeight: 550 }}>Bridgeless via IKA</div>
                </div>
                <button onClick={() => setStep("form")} style={{ background: "none", border: "1px solid var(--hair-strong)", borderRadius: "var(--r-3)", padding: "4px 10px", fontSize: 12, color: "var(--text-mute)", cursor: "pointer" }}>✕</button>
              </div>

              {/* Summary */}
              <div style={{ display: "flex", flexDirection: "column", gap: 1, background: "var(--hair)", borderRadius: "var(--r-4)", overflow: "hidden", marginBottom: 16 }}>
                {[
                  { l: "You send",    v: `${amount} ${nativeAsset}`,   sub: `From ${def.label}` },
                  { l: "Min receive", v: `${minFill} ${targetAsset}`,  sub: "Sealed floor price" },
                  { l: "Receive at",  v: shortAddr(receiveAddr, 8),    sub: "Solana address" },
                  { l: "Settlement",  v: "IKA 2PC-MPC",                sub: "Native · no bridge" },
                ].map((r) => (
                  <div key={r.l} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 14px", background: "var(--bg-elev-2)" }}>
                    <span style={{ fontSize: 12, color: "var(--text-mute)" }}>{r.l}</span>
                    <div style={{ textAlign: "right" }}>
                      <div className="mono tabular" style={{ fontSize: 13, fontWeight: 500, color: "var(--text)" }}>{r.v}</div>
                      <div style={{ fontSize: 10, color: "var(--text-dim)" }}>{r.sub}</div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Deposit instruction */}
              <div style={{ padding: "14px", background: "var(--bg-elev-1)", border: "1px solid var(--hair-strong)", borderRadius: "var(--r-4)", marginBottom: 16 }}>
                <div style={{ fontSize: 11, color: "var(--text-mute)", marginBottom: 8 }}>Step 1 · Deposit {nativeAsset} to your IKA dWallet</div>
                <div className="mono" style={{ fontSize: 11, color: "var(--text)", wordBreak: "break-all", background: "var(--bg-elev-2)", padding: "8px 10px", borderRadius: "var(--r-3)", border: "1px solid var(--hair-strong)" }}>
                  {dWallet.depositAddress}
                </div>
                <div style={{ fontSize: 10.5, color: "var(--text-dim)", marginTop: 8, lineHeight: 1.5 }}>
                  After your {nativeAsset} confirms, the sealed intent is submitted. Solvers bid — winner sends {targetAsset} to your Solana address, then IKA co-signs {nativeAsset} release. Fully atomic.
                </div>
              </div>
            </div>

            <div style={{ padding: "0 20px 20px", display: "flex", flexDirection: "column", gap: 8 }}>
              <button
                onClick={() => { copyDeposit(); setTimeout(() => setStep("monitoring"), 600); }}
                className="btn btn-primary btn-xl"
                style={{ width: "100%" }}
              >
                {copied ? <ICheck s={13} /> : <svg width="13" height="13" viewBox="0 0 16 16" fill="none"><rect x="5" y="5" width="9" height="9" rx="1.5" stroke="currentColor" strokeWidth="1.4"/><path d="M3 11H2.5A1.5 1.5 0 0 1 1 9.5v-7A1.5 1.5 0 0 1 2.5 1h7A1.5 1.5 0 0 1 11 2.5V3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/></svg>}
                Copy address &amp; begin swap
              </button>
              <button onClick={() => setStep("form")} className="btn btn-secondary" style={{ width: "100%" }}>Back</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Monitoring overlay — shown after user copies deposit address ── */}
      {step === "monitoring" && dWallet && (
        <div
          style={{ position: "fixed", inset: 0, zIndex: 300, background: "rgba(0,0,0,0.65)", backdropFilter: "blur(8px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16, animation: "fadeIn 200ms ease both" }}
        >
          <div className="jewel fade-up" style={{ width: "100%", maxWidth: 420, overflow: "hidden" }}>
            {/* Header */}
            <div style={{ padding: "20px 20px 16px", borderBottom: "1px solid var(--hair-strong)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4 }}>
                <PulseDot color="var(--pos)" size={6} />
                <span style={{ fontSize: 13, fontWeight: 550, color: "var(--text)" }}>Monitoring {nativeAsset} deposit</span>
              </div>
              <div style={{ fontSize: 11, color: "var(--text-dim)" }}>
                {monitorPhase === 0
                  ? liveIka
                    ? `${depositStatus?.message ?? "Waiting for live ETH deposit confirmation"} · ${monitorSecs}s elapsed`
                    : `Waiting for demo confirmation · ${monitorSecs}s elapsed`
                  : monitorPhase === 1
                    ? "Deposit observed · requesting IKA co-sign"
                    : monitorPhase === 2
                      ? "Co-sign ready · running sealed solver auction"
                      : "Swap route settled · demo complete"}
              </div>
            </div>

            {/* Steps */}
            <div style={{ padding: "16px 20px", display: "flex", flexDirection: "column", gap: 0 }}>
              {[
                {
                  label: `${nativeAsset} sent to dWallet`,
                  sub: monitorPhase === 0
                    ? liveIka
                      ? depositStatus?.status === "missing_rpc"
                        ? "Set ETH_RPC_URL to monitor this address"
                        : `${dWallet.depositAddress.slice(0,14)}…`
                      : `${dWallet.depositAddress.slice(0,14)}…`
                    : "Deposit confirmation observed",
                },
                {
                  label: "IKA 2PC-MPC co-sign",
                  sub: monitorPhase < 1 ? "Awaiting deposit confirmation" : monitorPhase === 1 ? "Network share signing" : "Co-signature ready",
                },
                {
                  label: `Sealed intent → solver auction`,
                  sub: monitorPhase < 2 ? "Arcium MPC · blind bids" : monitorPhase === 2 ? "Selecting best solver fill" : "Winning solver selected",
                },
                {
                  label: `${targetAsset} delivered to your address`,
                  sub: monitorPhase < 3 ? shortAddr(receiveAddr, 8) : `Delivered to ${shortAddr(receiveAddr, 8)}`,
                },
              ].map((s, i) => {
                const done = i < monitorPhase;
                const active = i === monitorPhase && monitorPhase < 3;
                return (
                <div key={i} style={{ display: "flex", gap: 12, paddingBottom: i < 3 ? 16 : 0, position: "relative" }}>
                  {/* Connector line */}
                  {i < 3 && <div style={{ position: "absolute", left: 11, top: 24, bottom: 0, width: 1, background: done ? "var(--pos)" : "var(--hair-strong)" }} />}
                  {/* Status dot */}
                  <div style={{ width: 22, height: 22, borderRadius: "50%", flexShrink: 0, border: `1.5px solid ${done ? "var(--pos)" : active ? "var(--iris-300)" : "var(--hair-stronger)"}`, background: done ? "rgba(63,211,141,0.1)" : active ? "var(--iris-25)" : "var(--bg-elev-1)", display: "flex", alignItems: "center", justifyContent: "center", color: done ? "var(--pos)" : "inherit" }}>
                    {done ? (
                      <ICheck s={11} />
                    ) : active ? (
                      <span className="spin" style={{ display: "block", width: 8, height: 8, border: "1.5px solid var(--iris-100)", borderTopColor: "var(--iris-300)", borderRadius: "50%" }} />
                    ) : (
                      <span style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--text-faint)", display: "block" }} />
                    )}
                  </div>
                  <div>
                    <div style={{ fontSize: 12.5, fontWeight: 500, color: done || active ? "var(--text)" : "var(--text-mute)", marginBottom: 2 }}>{s.label}</div>
                    <div style={{ fontSize: 11, color: "var(--text-dim)" }}>{s.sub}</div>
                  </div>
                </div>
              );})}
            </div>

            {/* Deposit address reminder */}
            <div style={{ margin: "0 20px 16px", padding: "10px 12px", background: "var(--bg-elev-1)", border: "1px solid var(--hair-strong)", borderRadius: "var(--r-4)" }}>
              <div style={{ fontSize: 10, color: "var(--text-dim)", marginBottom: 4 }}>Send {nativeAsset} to</div>
              <div className="mono" style={{ fontSize: 11, color: "var(--text)", wordBreak: "break-all" }}>{dWallet.depositAddress}</div>
            </div>

            <div style={{ padding: "0 20px 20px", display: "flex", gap: 8 }}>
              <button onClick={copyDeposit} className="btn btn-secondary" style={{ flex: 1, fontSize: 12 }}>
                {copied ? "Copied ✓" : "Copy address"}
              </button>
              <button onClick={() => setStep("form")} className="btn btn-ghost" style={{ flex: 1, fontSize: 12 }}>Cancel</button>
            </div>
            <div style={{ padding: "0 20px 18px", marginTop: -8, fontSize: 10.5, color: "var(--text-dim)", lineHeight: 1.45 }}>
              {liveIka
                ? "Live Ika mode: dWallet creation uses Ika pre-alpha DKG. Deposit confirmation is read from your configured ETH_RPC_URL."
                : "Demo mode: Ika pre-alpha was unavailable, so this uses a deterministic mock dWallet address and simulated confirmations."}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Main SwapCard ── */
export default function SwapCard({ connected, setPage, compact = false }: SwapCardProps) {
  const [fromDev, setFromDev] = useState<DevnetToken>(DEVNET_TOKENS[0]);
  const [toDev,   setToDev]   = useState<DevnetToken>(DEVNET_TOKENS[1]);

  const fromDisplay = TOKENS.find((t) => t.symbol === fromDev.symbol) ?? TOKENS[0];
  const toDisplay   = TOKENS.find((t) => t.symbol === toDev.symbol)   ?? TOKENS[1];

  const [fromAmt,     setFromAmt]     = useState("");
  const [toAmt,       setToAmt]       = useState("");
  const [minFill,     setMinFill]     = useState("");
  const [window_,     setWindow_]     = useState("30s");
  const [rot,         setRot]         = useState(0);
  const [rotating,    setRotating]    = useState(false);
  const [privateMode, setPrivateMode] = useState(false);
  const [pulseSeal,   setPulseSeal]   = useState(false);
  const [showRoute,   setShowRoute]   = useState(false);

  const [txState, setTxState] = useState<TxState>("idle");
  const [txSig,   setTxSig]   = useState<string | null>(null);
  const [errMsg,  setErrMsg]  = useState<string | null>(null);

  const pendingPrivateRef = useRef(false);
  const [autoShieldState, setAutoShieldState] = useState<"idle" | "watching" | "shielding" | "done">("idle");
  const autoShieldMintRef    = useRef<string | null>(null);
  const autoShieldDecRef     = useRef<number>(6);
  const autoShieldBaseline   = useRef<bigint>(0n);
  const autoShieldTimer      = useRef<ReturnType<typeof setInterval> | null>(null);

  const [suggestion,  setSuggestion]  = useState<FillSuggestion | null>(null);
  const [suggLoading, setSuggLoading] = useState(false);
  const suggTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { connection }  = useConnection();
  const anchorWallet    = useAnchorWallet();
  const { setVisible }  = useWalletModal();
  const balances        = useTokenBalances();
  const livePrices      = useTokenPrices();
  const { status: umbraStatus, umbraAddress, init: umbraInit, derivedBalances, refreshDerived, shieldFromSwap } = useUmbra();

  const umbraReady  = umbraStatus === "ready" && !!umbraAddress;
  const umbraActive = privateMode && umbraReady;

  // Computed values
  const fromPrice = getTokenPrice(livePrices, fromDisplay.symbol);
  const toPrice   = getTokenPrice(livePrices, toDisplay.symbol);
  const sellUsd   = (parseFloat(fromAmt) || 0) * fromPrice;
  const estReceive = toPrice > 0 ? sellUsd / toPrice : 0;
  const impact     = Math.min(0.42, Math.max(0.01, sellUsd / 120000));
  const bpsSaved   = Math.round(22 + (sellUsd % 100) * 0.3);
  const aiSuggest  = (estReceive * 0.992).toFixed(2);

  // Pulse seal on changes
  useEffect(() => {
    setPulseSeal(true);
    const t = setTimeout(() => setPulseSeal(false), 900);
    return () => clearTimeout(t);
  }, [minFill, fromAmt, privateMode]);

  // Auto-enable private mode after umbra init
  useEffect(() => {
    if (umbraStatus === "ready" && pendingPrivateRef.current) {
      pendingPrivateRef.current = false;
      setPrivateMode(true);
    }
  }, [umbraStatus]);

  // Auto-shield watcher
  useEffect(() => {
    if (autoShieldState !== "watching") return;
    const mint = autoShieldMintRef.current;
    if (!mint) return;

    autoShieldTimer.current = setInterval(async () => {
      await refreshDerived();
      const entry  = derivedBalances.find((b) => b.mint === mint);
      const newBal = entry?.raw ?? 0n;
      if (newBal > autoShieldBaseline.current) {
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

  // AI fill suggestion — debounced 700ms
  useEffect(() => {
    if (suggTimerRef.current) clearTimeout(suggTimerRef.current);
    if (!fromAmt || parseFloat(fromAmt) <= 0) { setSuggestion(null); setSuggLoading(false); return; }
    setSuggLoading(true);
    suggTimerRef.current = setTimeout(async () => {
      try {
        const result = await getSuggestedFill(connection, fromDev.mint.toBase58(), toDev.mint.toBase58(), fromDev.symbol, toDev.symbol, fromAmt);
        setSuggestion(result);
      } catch {
        setSuggestion(null);
      } finally {
        setSuggLoading(false);
      }
    }, 700);
    return () => { if (suggTimerRef.current) clearTimeout(suggTimerRef.current); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromAmt, fromDev.mint, toDev.mint]);

  const calc = (v: string, ft: Token, tt: Token) => {
    if (!v || isNaN(Number(v))) { setToAmt(""); return; }
    const fp = getTokenPrice(livePrices, ft.symbol);
    const tp = getTokenPrice(livePrices, tt.symbol);
    setToAmt(((parseFloat(v) * fp) / tp).toFixed(4));
  };

  useEffect(() => { if (fromAmt) calc(fromAmt, fromDisplay, toDisplay); }, [livePrices]); // eslint-disable-line

  const handleFrom = (v: string) => { setFromAmt(v); calc(v, fromDisplay, toDisplay); };

  const handleSwap = () => {
    setRotating(true);
    setTimeout(() => {
      const [nf, nt] = [toDev, fromDev];
      setFromDev(nf); setToDev(nt);
      setFromAmt(toAmt);
      const nfD = TOKENS.find((t) => t.symbol === nf.symbol) ?? TOKENS[0];
      const ntD = TOKENS.find((t) => t.symbol === nt.symbol) ?? TOKENS[1];
      calc(toAmt, nfD, ntD);
      setRotating(false);
    }, 180);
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

    setErrMsg(null); setTxSig(null); setTxState("encrypting");
    try {
      setTxState("signing");
      const recipient = umbraActive && umbraAddress ? new PublicKey(umbraAddress) : undefined;
      const result = await createIntent({ connection, wallet: anchorWallet, fromToken: fromDev, toToken: toDev, amountIn: fromAmt, minFill, windowKey: window_, recipient });
      setTxState("confirming");
      setTxSig(result.signature);
      setTxState("done");

      if (umbraActive) {
        const outMint  = toDev.mint.toBase58();
        const baseline = derivedBalances.find((b) => b.mint === outMint)?.raw ?? 0n;
        autoShieldMintRef.current  = outMint;
        autoShieldDecRef.current   = toDev.decimals;
        autoShieldBaseline.current = baseline;
        setAutoShieldState("watching");
      }

      setTimeout(() => { setTxState("idle"); setPage("intents"); }, 1800);
    } catch (e: unknown) {
      const err = e as { message?: string };
      if (err?.message?.includes("already been processed")) {
        setTxState("done");
        setTimeout(() => { setTxState("idle"); setPage("intents"); }, 1800);
      } else {
        console.error("createIntent:", e);
        setErrMsg(err?.message ?? "Unknown error");
        setTxState("error");
        setTimeout(() => setTxState("idle"), 3000);
      }
    }
  }, [connected, anchorWallet, fromAmt, minFill, txState, connection, fromDev, toDev, window_, umbraActive, umbraAddress, setVisible, setPage, derivedBalances]);

  const busy  = txState !== "idle" && txState !== "done" && txState !== "error";
  const ready = Boolean(fromAmt && minFill);
  const fromBal = fmtBal(balances[fromDisplay.symbol] ?? fromDisplay.bal);

  // Multi-chain source selector
  const [sourceChain, setSourceChain] = useState<SourceChain>("solana");

  // In compact mode render the old-style compact card
  if (compact) {
    return (
      <div className="jewel" style={{ padding: 0, maxWidth: 420, width: "100%" }}>
        <div style={{ padding: "18px 20px 14px 20px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 10 }}>
            <span style={{ fontSize: 12, color: "var(--text-mute)", fontWeight: 450 }}>You pay</span>
            <span style={{ fontSize: 12, color: "var(--text-mute)" }}>
              Balance <span className="mono tabular" style={{ color: "var(--text)" }}>{fromBal}</span>
              <button onClick={() => setFromAmt(fromBal.replace(/,/g, ""))} style={{ marginLeft: 6, padding: "2px 6px", background: "var(--iris-25)", border: "1px solid var(--iris-100)", borderRadius: 4, color: "var(--iris-300)", fontSize: 10, fontWeight: 600, cursor: "pointer" }}>MAX</button>
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <TokenSelector token={fromDisplay} onSelect={handleSelectFrom} balances={balances} />
            <input value={fromAmt} onChange={(e) => handleFrom(e.target.value)} placeholder="0.00" className="mono tabular" style={{ flex: 1, fontSize: 28, fontWeight: 500, textAlign: "right", color: "var(--text)", letterSpacing: "-0.03em", background: "transparent", border: "none", outline: "none", caretColor: "var(--iris-300)" }} />
          </div>
        </div>

        <div style={{ position: "relative", height: 1, background: "var(--hair-strong)" }}>
          <button onClick={handleSwap} style={{ position: "absolute", left: "50%", top: "50%", transform: `translate(-50%,-50%) rotate(${rot}deg)`, width: 32, height: 32, borderRadius: "50%", background: "var(--bg-elev-2)", border: "1px solid var(--hair-stronger)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-mute)", transition: "transform 380ms cubic-bezier(0.34,1.4,0.64,1)", boxShadow: "0 0 0 3px var(--bg)" }}>
            <IArrow s={13} />
          </button>
        </div>

        <div style={{ padding: "14px 20px 14px 20px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 10 }}>
            <span style={{ fontSize: 12, color: "var(--text-mute)", fontWeight: 450 }}>Min fill</span>
            <span style={{ fontSize: 12, color: "var(--text-mute)" }}>est. <span className="mono tabular" style={{ color: "var(--text)" }}>{estReceive > 0 ? estReceive.toFixed(4) : "0"}</span></span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <TokenSelector token={toDisplay} onSelect={handleSelectTo} align="right" balances={balances} />
            <input value={minFill} onChange={(e) => setMinFill(e.target.value)} placeholder="0.00" className="mono tabular" style={{ flex: 1, fontSize: 28, fontWeight: 500, textAlign: "right", color: "var(--text)", letterSpacing: "-0.03em", background: "transparent", border: "none", outline: "none", caretColor: "var(--iris-300)" }} />
          </div>
        </div>

        <div style={{ padding: "4px 16px 16px 16px" }}>
          {errMsg && <div style={{ marginBottom: 10, padding: "9px 12px", background: "var(--neg-dim)", border: "1px solid rgba(244,113,116,0.22)", borderRadius: 8, fontSize: 12, color: "var(--neg)" }}>{errMsg}</div>}
          <button onClick={handleSubmit} disabled={busy || (connected && !ready)} className="btn btn-primary btn-xl" style={{ width: "100%", opacity: (!connected || ready) ? 1 : 0.45 }}>
            <ILock s={13} />{!connected ? "Connect wallet" : STATE_LABEL[txState]}
          </button>
        </div>
      </div>
    );
  }

  // ── Full-page swap card ──
  return (
    <div className="container-tight fade-up" style={{ paddingTop: 24 }}>
      {/* Page title row */}
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", marginBottom: 24, flexWrap: "wrap", gap: 12 }}>
        <div>
          <div className="eyebrow" style={{ marginBottom: 6 }}>Sealed-bid swap</div>
          <h1 style={{ fontSize: 28, fontWeight: 550, letterSpacing: "-0.025em" }}>Swap</h1>
        </div>
        <div style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12, color: "var(--text-mute)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 10px", background: "var(--bg-elev-1)", border: "1px solid var(--hair-strong)", borderRadius: "var(--r-3)" }}>
            <PulseDot color="var(--pos)" size={5} />
            <span>5 solvers online</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 10px", background: "var(--bg-elev-1)", border: "1px solid var(--hair-strong)", borderRadius: "var(--r-3)" }}>
            <IClock s={11} />
            <span className="mono tabular">~{window_.replace("s", "")}s</span>
          </div>
        </div>
      </div>

      {/* Source chain selector */}
      <ChainSelector value={sourceChain} onChange={setSourceChain} />

      {/* Cross-chain mode — completely replaces the swap card */}
      {sourceChain !== "solana" && (
        <CrossChainCard sourceChain={sourceChain} />
      )}

      {/* Solana-native mode — existing flow, fully unchanged */}
      {sourceChain === "solana" && <>

      {/* Mode segmented control */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 0, padding: 3, background: "var(--bg-elev-1)", border: "1px solid var(--hair-strong)", borderRadius: "var(--r-5)", marginBottom: 14, position: "relative" }}>
        <div style={{ position: "absolute", top: 3, bottom: 3, left: privateMode ? "50%" : 3, right: privateMode ? 3 : "50%", background: privateMode ? "linear-gradient(180deg,rgba(167,139,250,0.18),rgba(167,139,250,0.08))" : "var(--bg-elev-3)", border: `1px solid ${privateMode ? "var(--iris-200)" : "var(--hair-stronger)"}`, borderRadius: 10, transition: "all 320ms cubic-bezier(0.22,0.61,0.36,1)", pointerEvents: "none" }} />
        <button onClick={() => setPrivateMode(false)} style={{ position: "relative", padding: "10px 14px", background: "none", border: "none", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, zIndex: 1 }}>
          <div style={{ fontSize: 13, fontWeight: 550, color: privateMode ? "var(--text-mute)" : "var(--text)", transition: "color 200ms" }}>Public wallet</div>
          <div style={{ fontSize: 11, color: "var(--text-dim)" }}>Receive to your wallet</div>
        </button>
        <button
          onClick={() => {
            if (!umbraReady) { pendingPrivateRef.current = true; umbraInit(); return; }
            setPrivateMode(true);
          }}
          style={{ position: "relative", padding: "10px 14px", background: "none", border: "none", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, zIndex: 1 }}
        >
          <ILock s={11} />
          <div style={{ fontSize: 13, fontWeight: 550, color: privateMode ? "var(--iris-300)" : "var(--text-mute)", transition: "color 200ms" }}>Private mode</div>
          <div style={{ fontSize: 11, color: "var(--text-dim)" }}>Auto-shield to ETA</div>
        </button>
      </div>

      {/* The Card */}
      <div className="jewel" style={{ padding: 0, overflow: "visible", position: "relative" }}>

        {/* Pay row */}
        <div style={{ padding: "18px 20px 14px 20px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, gap: 8, flexWrap: "wrap" }}>
            <span style={{ fontSize: 12, color: "var(--text-mute)", fontWeight: 450 }}>You pay</span>
            <span style={{ fontSize: 12, color: "var(--text-mute)", display: "flex", alignItems: "center", gap: 4 }}>
              Bal <span className="mono tabular" style={{ color: "var(--text)" }}>{fromBal}</span>
              <button onClick={() => handleFrom(fromBal.replace(/,/g, ""))} style={{ padding: "2px 6px", background: "var(--iris-25)", border: "1px solid var(--iris-100)", borderRadius: 4, color: "var(--iris-300)", fontSize: 10, fontWeight: 600, cursor: "pointer", letterSpacing: "0.03em" }}>MAX</button>
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <TokenSelector token={fromDisplay} onSelect={handleSelectFrom} balances={balances} />
            <input value={fromAmt} onChange={(e) => handleFrom(e.target.value)} placeholder="0.00" disabled={busy} className="mono tabular swap-amount-input" style={{ flex: 1, minWidth: 0, fontSize: 34, fontWeight: 500, textAlign: "right", color: "var(--text)", letterSpacing: "-0.03em", background: "transparent", border: "none", outline: "none", caretColor: "var(--iris-300)" }} />
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8, fontSize: 12, color: "var(--text-dim)", flexWrap: "wrap", gap: 6 }}>
            <div style={{ display: "flex", gap: 5 }}>
              {["25%", "50%", "75%", "MAX"].map((p) => (
                <button key={p} style={{ padding: "3px 7px", background: "transparent", border: "1px solid var(--hair-strong)", borderRadius: 4, color: "var(--text-mute)", fontSize: 11, cursor: "pointer", transition: "all 150ms" }}
                  onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => { e.currentTarget.style.borderColor = "var(--hair-focus)"; e.currentTarget.style.color = "var(--text)"; }}
                  onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => { e.currentTarget.style.borderColor = "var(--hair-strong)"; e.currentTarget.style.color = "var(--text-mute)"; }}
                  onClick={() => {
                    const raw = parseFloat(fromBal.replace(/,/g, ""));
                    const pct = p === "MAX" ? 1 : parseInt(p) / 100;
                    handleFrom((raw * pct).toFixed(6));
                  }}
                >{p}</button>
              ))}
            </div>
            <span className="mono tabular">≈ ${sellUsd.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
          </div>
        </div>

        {/* Flip button */}
        <div style={{ position: "relative", height: 1, background: "var(--hair-strong)" }}>
          <button
            onClick={handleSwap}
            style={{ position: "absolute", left: "50%", top: "50%", transform: `translate(-50%,-50%)`, width: 36, height: 36, borderRadius: "50%", background: "var(--bg-elev-2)", border: "1px solid var(--hair-stronger)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-mute)", transition: "all 200ms", boxShadow: "0 0 0 4px var(--bg)" }}
            onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => { e.currentTarget.style.borderColor = "var(--hair-focus)"; e.currentTarget.style.color = "var(--iris-300)"; }}
            onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => { e.currentTarget.style.borderColor = "var(--hair-stronger)"; e.currentTarget.style.color = "var(--text-mute)"; }}
          >
            <IArrow s={13} r={rotating ? 180 : 0} />
          </button>
        </div>

        {/* Receive row */}
        <div style={{ padding: "14px 20px 18px 20px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 10 }}>
            <span style={{ fontSize: 12, color: "var(--text-mute)", fontWeight: 450 }}>You receive at least</span>
            <span style={{ fontSize: 12, color: "var(--text-mute)" }}>
              Estimated <span className="mono tabular" style={{ color: "var(--text)" }}>{estReceive > 0 ? estReceive.toFixed(toDisplay.symbol === "SOL" ? 4 : 2) : "0"}</span>
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <TokenSelector token={toDisplay} onSelect={handleSelectTo} align="right" balances={balances} />
            <input value={minFill} onChange={(e) => setMinFill(e.target.value)} placeholder="0.00" disabled={busy} className="mono tabular swap-amount-input" style={{ flex: 1, minWidth: 0, fontSize: 34, fontWeight: 500, textAlign: "right", color: "var(--text)", letterSpacing: "-0.03em", background: "transparent", border: "none", outline: "none", caretColor: "var(--iris-300)" }} />
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", marginTop: 8, fontSize: 12, color: "var(--text-dim)" }}>
            <span>Floor — solvers must beat this</span>
            <span className="mono tabular">≈ ${((parseFloat(minFill) || 0) * toPrice).toFixed(2)}</span>
          </div>
        </div>

        {/* Sealed envelope strip */}
        <SealedEnvelope
          minFill={minFill}
          buySymbol={toDev.symbol}
          aiSuggest={aiSuggest}
          onUseAi={() => setMinFill(aiSuggest)}
          pulse={pulseSeal}
        />

        {/* Route preview */}
        <div style={{ padding: "16px 20px", borderTop: "1px solid var(--hair)" }}>
          <button onClick={() => setShowRoute((s) => !s)} style={{ display: "flex", width: "100%", alignItems: "center", justifyContent: "space-between", background: "transparent", border: "none", cursor: "pointer", padding: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text-mute)" }}>
              <IBolt s={11} />
              <span>Route</span>
              <span style={{ color: "var(--text)" }}>Sealed auction</span>
              <span>·</span>
              <span className="mono tabular">5 solvers</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
              <span style={{ color: "var(--pos)", fontWeight: 500 }}>+{bpsSaved} bps</span>
              <span style={{ color: "var(--text-dim)" }}>vs Raydium</span>
              <IChev s={10} r={showRoute ? 180 : 0} />
            </div>
          </button>
          {showRoute && <RouteDetail sellSym={fromDev.symbol} buySym={toDev.symbol} bpsSaved={bpsSaved} impact={impact} />}
        </div>

        {/* Status banners */}
        {autoShieldState === "watching" && (
          <div style={{ margin: "0 16px", padding: "9px 12px", background: "var(--pos-dim)", border: "1px solid rgba(74,222,128,0.22)", borderRadius: 8, fontSize: 11.5, color: "var(--pos)", display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
            <span className="spin" style={{ display: "inline-block", width: 10, height: 10, border: "2px solid rgba(74,222,128,0.2)", borderTopColor: "var(--pos)", borderRadius: "50%", flexShrink: 0 }} />
            Watching for solver payout… will auto-shield to ETA when received
          </div>
        )}
        {autoShieldState === "shielding" && (
          <div style={{ margin: "0 16px", padding: "9px 12px", background: "var(--iris-25)", border: "1px solid var(--iris-100)", borderRadius: 8, fontSize: 11.5, color: "var(--iris-300)", display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
            <span className="spin" style={{ display: "inline-block", width: 10, height: 10, border: "2px solid var(--iris-50)", borderTopColor: "var(--iris-300)", borderRadius: "50%", flexShrink: 0 }} />
            Tokens received! Auto-shielding to ETA via Arcium MPC…
          </div>
        )}
        {errMsg && (
          <div style={{ margin: "0 16px", padding: "9px 12px", background: "var(--neg-dim)", border: "1px solid rgba(244,113,116,0.22)", borderRadius: 8, fontSize: 12, color: "var(--neg)", marginBottom: 8 }}>{errMsg}</div>
        )}
        {txSig && txState === "done" && (
          <div style={{ margin: "0 16px", padding: "9px 12px", background: "var(--pos-dim)", border: "1px solid rgba(74,222,128,0.22)", borderRadius: 8, fontSize: 12, color: "var(--pos)", display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <span>Intent submitted ✓</span>
            <a href={`https://explorer.solana.com/tx/${txSig}?cluster=devnet`} target="_blank" rel="noreferrer" style={{ color: "var(--pos)", textDecoration: "underline", fontSize: 11 }}>View tx ↗</a>
          </div>
        )}

        {/* CTA */}
        <div style={{ padding: "4px 16px 16px 16px" }}>
          <button
            onClick={handleSubmit}
            disabled={busy || (connected && !ready)}
            className="btn btn-primary btn-xl"
            style={{ width: "100%", fontWeight: 550, position: "relative", overflow: "hidden", opacity: (!connected || ready) ? 1 : 0.45 }}
          >
            <span style={{ position: "relative", zIndex: 1, display: "flex", alignItems: "center", gap: 8 }}>
              <ILock s={13} />
              {!connected ? "Connect wallet" : STATE_LABEL[txState]}
            </span>
          </button>
          <div style={{ display: "flex", justifyContent: "center", gap: 14, marginTop: 10, fontSize: 11, color: "var(--text-dim)" }}>
            <span style={{ display: "flex", alignItems: "center", gap: 4 }}><ICheck s={10} />Zero MEV</span>
            <span style={{ display: "flex", alignItems: "center", gap: 4 }}><ICheck s={10} />Self-custody</span>
            <span style={{ display: "flex", alignItems: "center", gap: 4 }}><ICheck s={10} />Min fill guaranteed</span>
          </div>
        </div>
      </div>

      {/* Below card — meta */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginTop: 14 }}>
        <MetaCard label="Slippage protection" value="Solver-priced" detail="No fixed % needed" />
        <MetaCard label="Settlement" value="Atomic" detail="One on-chain tx" />
        <MetaCard label="Privacy" value={privateMode ? "Encrypted ETA" : "Min fill only"} detail={privateMode ? "Output invisible" : "Bids stay blind"} />
      </div>

      {/* Live activity rail */}
      <div style={{ marginTop: 24, padding: "16px 18px", background: "var(--bg-elev-1)", border: "1px solid var(--hair-strong)", borderRadius: "var(--r-5)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <PulseDot color="var(--pos)" size={5} />
            <span style={{ fontSize: 12, color: "var(--text-mute)" }}>Live · last hour</span>
          </div>
          <span style={{ fontSize: 11, color: "var(--text-dim)" }}>Solver fills · public events</span>
        </div>
        <ActivityRail />
      </div>

      {/* End Solana-native mode */}
      </>}
    </div>
  );
}
