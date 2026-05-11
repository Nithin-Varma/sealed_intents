"use client";

import React, { useState, useEffect } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { ILock, IArrow, PulseDot, StatusBadge } from "@/components/Icons";
import { fetchAllIntents, OnChainIntent } from "@/lib/programClient";
import { tokenByMint, fromBaseUnits } from "@/lib/tokens";

const SOLVERS = [
  { id: "jane",  name: "Jane Street", vol24h: "$1.2M", winRate: 42 },
  { id: "wint",  name: "Wintermute",  vol24h: "$840K", winRate: 31 },
  { id: "gsr",   name: "GSR",         vol24h: "$520K", winRate: 18 },
  { id: "amber", name: "Amber Group", vol24h: "$210K", winRate: 9  },
];

/* ── Countdown ring ── */
function CountdownRing({ elapsed, total }: { elapsed: number; total: number }) {
  const r   = 88;
  const c   = 2 * Math.PI * r;
  const pct = elapsed / total;
  return (
    <div style={{ position: "relative", width: 220, height: 220 }}>
      <svg width="220" height="220" style={{ transform: "rotate(-90deg)" }}>
        <circle cx="110" cy="110" r={r} fill="none" stroke="var(--bg-elev-3)" strokeWidth="2" />
        <circle cx="110" cy="110" r={r} fill="none" stroke="url(#ringG)" strokeWidth="2" strokeDasharray={c} strokeDashoffset={c * (1 - pct)} strokeLinecap="round" style={{ transition: "stroke-dashoffset 1s linear" }} />
        <defs>
          <linearGradient id="ringG" x1="0" y1="0" x2="220" y2="220">
            <stop offset="0" stopColor="#A78BFA" />
            <stop offset="1" stopColor="#7048E8" />
          </linearGradient>
        </defs>
      </svg>
      <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 4 }}>
        <div className="eyebrow" style={{ color: "var(--text-dim)" }}>Auction closes in</div>
        <div className="mono tabular" style={{ fontSize: 54, fontWeight: 480, letterSpacing: "-0.04em", lineHeight: 1, color: "var(--text)" }}>{total - elapsed}</div>
        <div style={{ fontSize: 11.5, color: "var(--text-mute)" }}>seconds remaining</div>
      </div>
    </div>
  );
}

export default function AuctionPage() {
  const { connection } = useConnection();
  const [tick,    setTick]    = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [intent,  setIntent]  = useState<OnChainIntent | null>(null);
  const [loading, setLoading] = useState(true);
  const windowSec = 30;

  // Load most recent open intent
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const all = await fetchAllIntents(connection);
        const open = all.filter((i) => i.status === "open");
        open.sort((a, b) => b.endTime - a.endTime);
        if (!cancelled) {
          setIntent(open[0] ?? all.sort((a, b) => b.endTime - a.endTime)[0] ?? null);
          setLoading(false);
        }
      } catch (e) {
        console.error("fetchAllIntents:", e);
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [connection]);

  // Tick
  useEffect(() => {
    const t = setInterval(() => {
      setTick((x) => x + 1);
      if (intent) {
        const now = Math.floor(Date.now() / 1000);
        const el  = Math.min(windowSec, Math.max(0, windowSec - (intent.endTime - now)));
        setElapsed(el);
      }
    }, 1000);
    return () => clearInterval(t);
  }, [intent]);

  const tokenIn  = intent ? tokenByMint(intent.tokenInMint)  : null;
  const tokenOut = intent ? tokenByMint(intent.tokenOutMint) : null;
  const sellStr  = intent && tokenIn  ? `${fromBaseUnits(intent.amountIn, tokenIn.decimals).slice(0, 8)} ${tokenIn.symbol}` : "?";
  const buyStr   = tokenOut ? tokenOut.symbol : "?";
  const status   = intent ? (intent.status === "biddingClosed" || intent.status === "determining" ? "computing" : intent.status) : "open";

  const secsLeft = intent ? Math.max(0, intent.endTime - Math.floor(Date.now() / 1000)) : 0;

  return (
    <div className="container fade-up" style={{ paddingTop: 24 }}>
      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 24, gap: 12, flexWrap: "wrap" }}>
        <div>
          <div className="eyebrow" style={{ marginBottom: 6 }}>Live · this auction closes in {secsLeft}s</div>
          <h1 style={{ fontSize: 28, fontWeight: 550, letterSpacing: "-0.025em" }}>Auction theatre</h1>
        </div>
        <span style={{ padding: "6px 10px", background: "var(--bg-elev-1)", border: "1px solid var(--hair-strong)", borderRadius: "var(--r-3)", fontSize: 11, color: "var(--text-mute)", display: "flex", alignItems: "center", gap: 6 }}>
          <PulseDot color="var(--pos)" size={5} />
          {SOLVERS.length} solvers connected
        </span>
      </div>

      {loading ? (
        <div className="jewel" style={{ padding: "80px 32px", textAlign: "center" }}>
          <span className="spin" style={{ display: "inline-block", width: 28, height: 28, border: "3px solid var(--iris-50)", borderTopColor: "var(--iris-300)", borderRadius: "50%", marginBottom: 16 }} />
          <div style={{ fontSize: 13, color: "var(--text-mute)" }}>Loading live intent…</div>
        </div>
      ) : !intent ? (
        <div className="jewel" style={{ padding: "80px 32px", textAlign: "center" }}>
          <div style={{ fontSize: 13, color: "var(--text-mute)" }}>No open intents right now. Submit a swap to start an auction.</div>
        </div>
      ) : (
        <div className="grid-auction">
          {/* Main stage */}
          <div className="jewel" style={{ padding: 0, overflow: "hidden" }}>
            <div style={{ padding: "18px 22px", borderBottom: "1px solid var(--hair)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <div className="mono" style={{ fontSize: 12, color: "var(--text-dim)", marginBottom: 2 }}>
                  {intent.pda.slice(0, 4)}…{intent.pda.slice(-4)}
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 18, fontWeight: 550 }}>
                  <span className="mono tabular">{sellStr}</span>
                  <IArrow s={12} r={-90} />
                  <span>{buyStr}</span>
                </div>
              </div>
              <StatusBadge status={status} />
            </div>

            {/* Countdown ring */}
            <div style={{ padding: "40px 24px", display: "flex", justifyContent: "center", position: "relative" }}>
              <div style={{ position: "absolute", inset: 0, background: "radial-gradient(circle at 50% 50%,rgba(167,139,250,0.08),transparent 60%)", pointerEvents: "none" }} />
              <CountdownRing elapsed={elapsed} total={windowSec} />
            </div>

            {/* Sealed min fill vault bar */}
            <div style={{ padding: "0 22px 22px" }}>
              <div className="eyebrow" style={{ marginBottom: 10 }}>Sealed min fill</div>
              <div
                className="encrypting"
                style={{ padding: "14px 16px", background: "var(--iris-25)", border: "1px solid var(--iris-100)", borderRadius: "var(--r-4)", display: "flex", alignItems: "center", gap: 10, position: "relative", overflow: "hidden" }}
              >
                <ILock s={14} />
                <div style={{ flex: 1, fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--iris-300)", letterSpacing: "0.1em", display: "flex", gap: 4, flexWrap: "wrap" }}>
                  {Array.from({ length: 32 }).map((_, i) => (
                    <span key={i} style={{ opacity: 0.5 + 0.5 * Math.sin(tick + i * 0.5), animation: `encrypt-glyph 1.6s ease-in-out ${i * 0.04}s infinite` }}>
                      {String.fromCharCode(97 + (i * 7 + tick) % 26)}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Bid stream */}
          <div className="jewel" style={{ padding: 0, display: "flex", flexDirection: "column" }}>
            <div style={{ padding: "14px 18px", borderBottom: "1px solid var(--hair)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 13, fontWeight: 550 }}>Bid stream</span>
              <span className="mono tabular" style={{ fontSize: 11, color: "var(--text-dim)" }}>{intent.bidCount}/{SOLVERS.length}</span>
            </div>
            <div style={{ flex: 1, padding: "4px 0", overflowY: "auto" }}>
              {SOLVERS.map((s, i) => (
                <div key={s.id} style={{ padding: "12px 18px", borderBottom: i < SOLVERS.length - 1 ? "1px solid var(--hair)" : "none", display: "flex", alignItems: "center", gap: 10 }}>
                  <div style={{ width: 28, height: 28, borderRadius: 8, background: "var(--bg-elev-3)", border: "1px solid var(--hair-stronger)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10, fontWeight: 600, color: "var(--text-mute)", fontFamily: "var(--font-mono)" }}>
                    {s.name.slice(0, 2).toUpperCase()}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 500 }}>{s.name}</div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: "var(--iris-300)", fontFamily: "var(--font-mono)", marginTop: 2 }}>
                      <ILock s={9} />
                      <span style={{ letterSpacing: "0.08em" }}>
                        {Array.from({ length: 6 }).map((_, j) => String.fromCharCode(97 + (j * 3 + tick) % 26)).join("")}
                      </span>
                    </div>
                  </div>
                  <PulseDot color="var(--iris-300)" size={5} />
                </div>
              ))}
            </div>
            <div style={{ padding: "14px 18px", borderTop: "1px solid var(--hair-strong)", background: "var(--bg-elev-2)" }}>
              <div className="eyebrow" style={{ marginBottom: 6 }}>After window closes</div>
              <div style={{ fontSize: 11.5, color: "var(--text-mute)", lineHeight: 1.5 }}>
                MPC decrypts all bids, compares against your sealed floor, and selects the highest valid bidder. Settlement is atomic — reverts if any party fails.
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
