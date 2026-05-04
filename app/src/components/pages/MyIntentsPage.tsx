"use client";

import { useState, useEffect, useCallback } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { useAnchorWallet } from "@solana/wallet-adapter-react";
import { ILock } from "@/components/Icons";
import { fetchUserIntents, OnChainIntent, IntentStatus } from "@/lib/programClient";
import { tokenByMint, fromBaseUnits } from "@/lib/tokens";

// ─── status display config ────────────────────────────────────────────────────

const STATUS_CFG: Record<string, { c: string; bg: string; b: string; l: string; dot: boolean }> = {
  open:      { c: "#22d3ee", bg: "rgba(6,182,212,.1)",   b: "rgba(6,182,212,.25)",   l: "Open",      dot: true  },
  computing: { c: "#a855f7", bg: "rgba(124,58,237,.1)",  b: "rgba(124,58,237,.25)",  l: "Computing", dot: true  },
  settled:   { c: "#10b981", bg: "rgba(16,185,129,.1)",  b: "rgba(16,185,129,.25)",  l: "Settled",   dot: false },
  executed:  { c: "#34d399", bg: "rgba(16,185,129,.07)", b: "rgba(16,185,129,.18)",  l: "Executed",  dot: false },
  failed:    { c: "#f87171", bg: "rgba(239,68,68,.09)",  b: "rgba(239,68,68,.22)",   l: "Failed",    dot: false },
};

function Badge({ status }: { status: string }) {
  const m = STATUS_CFG[status] ?? { c: "#64748b", bg: "transparent", b: "transparent", l: status, dot: false };
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "3px 10px", borderRadius: 20, background: m.bg, border: `1px solid ${m.b}`, fontSize: 11, fontWeight: 600, color: m.c, whiteSpace: "nowrap" }}>
      {m.dot && (
        <div style={{ width: 5, height: 5, borderRadius: "50%", background: m.c }} className={status === "computing" ? "pdot" : ""} />
      )}
      {m.l}
    </span>
  );
}

// ─── helpers ──────────────────────────────────────────────────────────────────

/** Map on-chain status variants to the 5 display states */
function mapStatus(s: IntentStatus): string {
  if (s === "biddingClosed" || s === "determining") return "computing";
  return s;
}

/** Human-readable time relative to intent's endTime */
function fmtTime(endTime: number, status: string): string {
  const now  = Math.floor(Date.now() / 1000);
  const diff = endTime - now;
  if (status === "open" && diff > 0) return `${diff}s left`;
  const ago = now - endTime;
  if (ago < 60)     return `${ago}s ago`;
  if (ago < 3600)   return `${Math.floor(ago / 60)}m ago`;
  if (ago < 86400)  return `${Math.floor(ago / 3600)}h ago`;
  return `${Math.floor(ago / 86400)}d ago`;
}

/** Abbreviated PDA for the ID column: "7xKp...3mNq" */
function abbrevPDA(pda: string): string {
  return `${pda.slice(0, 4)}…${pda.slice(-4)}`;
}

const FILTERS = ["all", "open", "computing", "settled", "executed", "failed"];
const COLS    = ["Intent", "Sell", "Buy", "Min Fill", "Status", "Time", "Fill"];

// ─── component ────────────────────────────────────────────────────────────────

export default function MyIntentsPage() {
  const { connection } = useConnection();
  const anchorWallet   = useAnchorWallet();

  const [intents,  setIntents]  = useState<OnChainIntent[]>([]);
  const [loading,  setLoading]  = useState(false);
  const [error,    setError]    = useState<string | null>(null);
  const [filter,   setFilter]   = useState("all");
  const [lastFetch, setLastFetch] = useState(0);

  const load = useCallback(async () => {
    if (!anchorWallet) return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchUserIntents(connection, anchorWallet);
      // Sort newest first (highest endTime first)
      data.sort((a, b) => b.endTime - a.endTime);
      setIntents(data);
      setLastFetch(Date.now());
    } catch (e: any) {
      console.error("fetchUserIntents:", e);
      setError(e?.message ?? "Failed to load intents");
    } finally {
      setLoading(false);
    }
  }, [connection, anchorWallet]);

  // Initial load + auto-refresh every 15 s
  useEffect(() => {
    load();
    const id = setInterval(load, 15_000);
    return () => clearInterval(id);
  }, [load]);

  // ── filter ──
  const filtered = filter === "all"
    ? intents
    : intents.filter((i) => mapStatus(i.status) === filter);

  // ── not connected ──
  if (!anchorWallet) {
    return (
      <div className="dot-grid" style={{ minHeight: "calc(100vh - 58px)", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div style={{ textAlign: "center", color: "#475569" }}>
          <div style={{ fontSize: 36, marginBottom: 12 }}>🔒</div>
          <div style={{ fontSize: 15, fontWeight: 600, color: "#94a3b8", marginBottom: 6 }}>Connect your wallet</div>
          <div style={{ fontSize: 13 }}>Your intents will appear here after connecting.</div>
        </div>
      </div>
    );
  }

  return (
    <div className="dot-grid" style={{ minHeight: "calc(100vh - 58px)", padding: "44px 28px 70px" }}>
      <div style={{ maxWidth: 960, margin: "0 auto" }}>

        {/* Header */}
        <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", marginBottom: 22 }}>
          <div>
            <h2 style={{ fontSize: 24, fontWeight: 800, letterSpacing: "-.04em", color: "#f1f5f9", marginBottom: 3 }}>My Intents</h2>
            <p style={{ color: "#64748b", fontSize: 13.5 }}>Live sealed-bid swap history · refreshes every 15s</p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {loading && (
              <span style={{ fontSize: 11, color: "#475569", display: "flex", alignItems: "center", gap: 5 }}>
                <span className="spin" style={{ display: "inline-block", width: 10, height: 10, border: "2px solid #334155", borderTopColor: "#a78bfa", borderRadius: "50%" }} />
                Syncing…
              </span>
            )}
            {lastFetch > 0 && !loading && (
              <span style={{ fontSize: 11, color: "#334155" }}>
                Updated {new Date(lastFetch).toLocaleTimeString()}
              </span>
            )}
            <button
              onClick={load}
              disabled={loading}
              style={{ padding: "5px 12px", borderRadius: 8, fontSize: 11.5, fontWeight: 600, cursor: loading ? "wait" : "pointer", fontFamily: "Inter, sans-serif", border: "1px solid rgba(124,58,237,.3)", background: "rgba(124,58,237,.08)", color: "#a78bfa", transition: "all .15s" }}
            >
              ↻ Refresh
            </button>
          </div>
        </div>

        {/* Error */}
        {error && (
          <div style={{ marginBottom: 16, padding: "10px 14px", background: "rgba(239,68,68,.08)", border: "1px solid rgba(239,68,68,.2)", borderRadius: 10, fontSize: 12.5, color: "#fca5a5" }}>
            ⚠ {error}
          </div>
        )}

        {/* Filters */}
        <div style={{ display: "flex", gap: 5, marginBottom: 18, flexWrap: "wrap" }}>
          {FILTERS.map((t) => (
            <button
              key={t}
              onClick={() => setFilter(t)}
              style={{
                padding: "5px 13px",
                borderRadius: 8,
                fontSize: 11.5,
                fontWeight: 600,
                cursor: "pointer",
                fontFamily: "Inter, sans-serif",
                border: filter === t ? "1px solid rgba(124,58,237,.5)" : "1px solid rgba(255,255,255,.06)",
                background: filter === t ? "rgba(124,58,237,.14)" : "rgba(10,14,26,.7)",
                color: filter === t ? "#c4b5fd" : "#475569",
                transition: "all .15s",
                textTransform: "capitalize",
              }}
            >
              {t}
              {t !== "all" && intents.filter((i) => mapStatus(i.status) === t).length > 0 && (
                <span style={{ marginLeft: 5, background: "rgba(124,58,237,.25)", borderRadius: 10, padding: "1px 5px", fontSize: 10 }}>
                  {intents.filter((i) => mapStatus(i.status) === t).length}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Table */}
        <div className="glass-d" style={{ borderRadius: 18, overflow: "hidden" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ borderBottom: "1px solid rgba(255,255,255,.05)" }}>
                {COLS.map((h) => (
                  <th key={h} style={{ padding: "12px 16px", textAlign: "left", fontSize: 10.5, fontWeight: 600, color: "#475569", letterSpacing: ".07em", textTransform: "uppercase" }}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map((intent) => {
                const displayStatus = mapStatus(intent.status);
                const isActive      = displayStatus === "open" || displayStatus === "computing";
                const tokenIn       = tokenByMint(intent.tokenInMint);
                const tokenOut      = tokenByMint(intent.tokenOutMint);

                const sellStr = tokenIn
                  ? `${fromBaseUnits(intent.amountIn, tokenIn.decimals)} ${tokenIn.symbol}`
                  : `? (${abbrevPDA(intent.tokenInMint)})`;

                const buyStr = tokenOut?.symbol ?? abbrevPDA(intent.tokenOutMint);

                const fillStr =
                  intent.fillAmount > BigInt(0) && tokenOut
                    ? `${fromBaseUnits(intent.fillAmount, tokenOut.decimals)} ${tokenOut.symbol}`
                    : "—";

                const explorerUrl = `https://explorer.solana.com/address/${intent.pda}?cluster=devnet`;

                return (
                  <tr key={intent.pda} className="trow" style={{ borderBottom: "1px solid rgba(255,255,255,.03)", transition: "background .15s" }}>
                    {/* Intent PDA */}
                    <td style={{ padding: "13px 16px" }}>
                      <a
                        href={explorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        style={{ fontFamily: "JetBrains Mono, monospace", fontSize: 11.5, color: "#a78bfa", textDecoration: "none" }}
                        title={intent.pda}
                      >
                        {abbrevPDA(intent.pda)}
                      </a>
                      {intent.bidCount > 0 && (
                        <div style={{ fontSize: 10, color: "#475569", marginTop: 2 }}>{intent.bidCount} bid{intent.bidCount !== 1 ? "s" : ""}</div>
                      )}
                    </td>

                    {/* Sell */}
                    <td style={{ padding: "13px 16px", fontFamily: "JetBrains Mono, monospace", fontSize: 12.5, color: "#f1f5f9" }}>
                      {sellStr}
                    </td>

                    {/* Buy */}
                    <td style={{ padding: "13px 16px", fontFamily: "JetBrains Mono, monospace", fontSize: 12.5, color: "#94a3b8" }}>
                      {buyStr}
                    </td>

                    {/* Min Fill */}
                    <td style={{ padding: "13px 16px", fontSize: 12 }}>
                      <span style={{ display: "flex", alignItems: "center", gap: 4, color: isActive ? "#334155" : "#94a3b8" }}>
                        <ILock s={10} />
                        {isActive ? "encrypted" : "revealed"}
                      </span>
                    </td>

                    {/* Status */}
                    <td style={{ padding: "13px 16px" }}>
                      <Badge status={displayStatus} />
                    </td>

                    {/* Time */}
                    <td style={{ padding: "13px 16px", fontSize: 12, color: "#64748b", fontFamily: "JetBrains Mono, monospace", whiteSpace: "nowrap" }}>
                      {fmtTime(intent.endTime, displayStatus)}
                    </td>

                    {/* Fill */}
                    <td style={{ padding: "13px 16px", fontFamily: "JetBrains Mono, monospace", fontSize: 12.5, color: fillStr !== "—" ? "#10b981" : "#334155" }}>
                      {fillStr}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {/* Empty states */}
          {filtered.length === 0 && !loading && (
            <div style={{ padding: 52, textAlign: "center" }}>
              {intents.length === 0 ? (
                <>
                  <div style={{ fontSize: 32, marginBottom: 10 }}>📋</div>
                  <div style={{ fontSize: 14, fontWeight: 600, color: "#94a3b8", marginBottom: 5 }}>No intents yet</div>
                  <div style={{ fontSize: 12.5, color: "#475569" }}>Submit a swap from the Swap page to get started.</div>
                </>
              ) : (
                <div style={{ fontSize: 13, color: "#475569" }}>No {filter} intents.</div>
              )}
            </div>
          )}

          {/* Loading skeleton */}
          {loading && intents.length === 0 && (
            <div style={{ padding: "20px 0" }}>
              {[1, 2, 3].map((i) => (
                <div key={i} style={{ display: "flex", gap: 16, padding: "13px 16px", borderBottom: "1px solid rgba(255,255,255,.03)", opacity: 1 - i * 0.2 }}>
                  {[80, 110, 70, 70, 80, 60, 70].map((w, j) => (
                    <div key={j} style={{ width: w, height: 14, borderRadius: 4, background: "rgba(255,255,255,.04)" }} />
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
