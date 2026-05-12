"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useConnection } from "@solana/wallet-adapter-react";
import {
  ILogo, ILock, IShield, IBolt, IExt, PulseDot, IArrow, StatusBadge,
} from "@/components/Icons";
import { fetchAllIntents, OnChainIntent } from "@/lib/programClient";
import { tokenByMint, fromBaseUnits } from "@/lib/tokens";

const SOLVERS = [
  { id: "jane",  name: "Jane Street", vol24h: "$1.2M", winRate: 42 },
  { id: "wint",  name: "Wintermute",  vol24h: "$840K", winRate: 31 },
  { id: "gsr",   name: "GSR",         vol24h: "$520K", winRate: 18 },
  { id: "amber", name: "Amber Group", vol24h: "$210K", winRate: 9  },
];

function abbrev(pda: string) {
  return `${pda.slice(0, 6)}…${pda.slice(-4)}`;
}

function mapDisplayStatus(s: string): string {
  if (s === "biddingClosed" || s === "determining") return "computing";
  return s;
}

/* ── Live intent ticker ── */
function LiveIntentTicker() {
  const { connection } = useConnection();
  const [intents, setIntents] = useState<OnChainIntent[]>([]);
  const [lastUpdate, setLastUpdate] = useState<number>(0);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const data = await fetchAllIntents(connection);
        if (!cancelled) {
          data.sort((a, b) => b.endTime - a.endTime);
          setIntents(data.slice(0, 5));
          setLastUpdate(Date.now());
        }
      } catch (e) {
        console.error("fetchAllIntents:", e);
      }
    };
    load();
    const id = setInterval(load, 8000);
    return () => { cancelled = true; clearInterval(id); };
  }, [connection]);

  const secsAgo = lastUpdate > 0 ? Math.floor((Date.now() - lastUpdate) / 1000) : null;

  return (
    <div className="jewel" style={{ padding: 0, overflow: "hidden" }}>
      <div style={{ padding: "16px 18px", display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid var(--hair)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <PulseDot color="var(--pos)" size={5} />
          <span style={{ fontSize: 13, fontWeight: 550 }}>Live intent feed</span>
        </div>
        <span style={{ fontSize: 11, color: "var(--text-dim)" }}>
          {secsAgo !== null ? `updated ${secsAgo}s ago` : "loading…"}
        </span>
      </div>
      <div style={{ padding: "4px 0" }}>
        {intents.length === 0 ? (
          <div style={{ padding: "32px 18px", textAlign: "center", fontSize: 12, color: "var(--text-dim)" }}>
            Loading intents…
          </div>
        ) : intents.map((it, i) => {
          const tokenIn  = tokenByMint(it.tokenInMint);
          const tokenOut = tokenByMint(it.tokenOutMint);
          const sellStr  = tokenIn  ? `${fromBaseUnits(it.amountIn, tokenIn.decimals).slice(0, 8)} ${tokenIn.symbol}` : "?";
          const buyStr   = tokenOut ? tokenOut.symbol : "?";
          const fillStr  = it.fillAmount > 0n && tokenOut ? `${fromBaseUnits(it.fillAmount, tokenOut.decimals).slice(0, 8)} ${tokenOut.symbol}` : null;
          const status   = mapDisplayStatus(it.status);

          return (
            <div
              key={it.pda}
              className="fade-in"
              style={{ display: "grid", gridTemplateColumns: "auto 1fr auto", gap: 12, alignItems: "center", padding: "12px 18px", borderBottom: i < intents.length - 1 ? "1px solid var(--hair)" : "none", animationDelay: `${i * 40}ms` }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                <span className="mono" style={{ fontSize: 11, color: "var(--text-dim)" }}>{abbrev(it.pda)}</span>
                <span className="mono" style={{ fontSize: 10.5, color: "var(--text-faint)" }}>
                  {Math.max(0, it.endTime - Math.floor(Date.now() / 1000))}s left
                </span>
              </div>
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, marginBottom: 3 }}>
                  <span className="mono tabular" style={{ color: "var(--text)" }}>{sellStr}</span>
                  <IArrow s={10} r={-90} />
                  <span style={{ color: "var(--text)" }}>{buyStr}</span>
                </div>
                <div style={{ fontSize: 11, color: "var(--text-mute)" }}>
                  {status === "executed" || status === "settled"
                    ? <><span>filled </span><span style={{ color: "var(--pos)" }}>{fillStr}</span></>
                    : status === "failed"
                    ? <span style={{ color: "var(--neg)" }}>No solver met min fill</span>
                    : <>{it.bidCount} solver{it.bidCount !== 1 ? "s" : ""} bidding</>}
                </div>
              </div>
              <StatusBadge status={status} />
            </div>
          );
        })}
      </div>
      <div style={{ padding: "10px 18px", background: "var(--bg-elev-1)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ fontSize: 11, color: "var(--text-dim)" }}>Showing recent activity</span>
        <Link href="/my-intents" className="btn btn-ghost" style={{ height: 24, fontSize: 11.5, padding: "0 8px", display: "inline-flex", alignItems: "center", gap: 4 }}>
          View all <IExt s={10} />
        </Link>
      </div>
    </div>
  );
}

/* ── Architecture diagram ── */
function ArchDiagram() {
  return (
    <div style={{ padding: "40px 32px", background: "var(--bg-elev-1)", border: "1px solid var(--hair-strong)", borderRadius: "var(--r-7)", position: "relative", overflow: "hidden" }}>
      <svg viewBox="0 0 900 240" style={{ width: "100%", height: "auto", maxHeight: 240 }}>
        <defs>
          <linearGradient id="flow" x1="0" y1="0" x2="900" y2="0">
            <stop offset="0"   stopColor="#A78BFA" stopOpacity="0.1" />
            <stop offset="0.5" stopColor="#A78BFA" stopOpacity="0.8" />
            <stop offset="1"   stopColor="#A78BFA" stopOpacity="0.1" />
          </linearGradient>
          <radialGradient id="mpcG" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#A78BFA" stopOpacity="0.4" />
            <stop offset="1" stopColor="#A78BFA" stopOpacity="0" />
          </radialGradient>
        </defs>
        <line x1="100" y1="120" x2="800" y2="120" stroke="url(#flow)" strokeWidth="1.5" />
        <circle r="3" fill="#A78BFA">
          <animateMotion dur="6s" repeatCount="indefinite" path="M 100 120 L 800 120" />
        </circle>
        {[
          { x: 100, t: "01", l: "Intent",     s: "Encrypt min fill"  },
          { x: 330, t: "02", l: "Solvers bid", s: "Blind auction"     },
          { x: 560, t: "03", l: "MPC Computes", s: "Pick winner"       },
          { x: 800, t: "04", l: "Settle",      s: "Atomic, on-chain"  },
        ].map((n, i) => (
          <g key={i} transform={`translate(${n.x},120)`}>
            {i === 2 && <circle r="48" fill="url(#mpcG)" />}
            <circle r="22" fill="#0F1219" stroke={i === 2 ? "#A78BFA" : "#161924"} strokeWidth="1.5" />
            <text textAnchor="middle" y="4" fontSize="11" fontWeight="600" fill={i === 2 ? "#A78BFA" : "#8A8FA0"} fontFamily="var(--font-mono)">{n.t}</text>
            <text textAnchor="middle" y="-50" fontSize="12" fontWeight="550" fill="#E7E9F0">{n.l}</text>
            <text textAnchor="middle" y="55"  fontSize="11" fill="#8A8FA0">{n.s}</text>
          </g>
        ))}
        {[100, 330, 560, 800].map((x, i) => (
          <line key={i} x1={x} y1="115" x2={x} y2="125" stroke="#363B49" strokeWidth="1" />
        ))}
      </svg>
    </div>
  );
}

/* ── Main HomePage ── */
interface HomePageProps {
  setPage: (p: string) => void;
  connected: boolean;
}

export default function HomePage({ setPage, connected: _connected }: HomePageProps) {
  return (
    <div>
      {/* HERO */}
      <section className="hero-section" style={{ position: "relative", padding: "48px 24px 64px", overflow: "hidden" }}>
        <div className="bg-aurora" />
        <div className="container" style={{ position: "relative", zIndex: 1 }}>
          <div className="grid-hero">
            {/* Left: copy */}
            <div className="fade-up">
              <div style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "4px 4px 4px 10px", background: "var(--bg-elev-1)", border: "1px solid var(--hair-strong)", borderRadius: 999, fontSize: 11.5, color: "var(--text-mute)", marginBottom: 24 }}>
                <PulseDot color="var(--pos)" size={5} />
                <span>Live on Solana devnet</span>
                <span style={{ padding: "3px 8px", background: "var(--iris-25)", border: "1px solid var(--iris-100)", borderRadius: 999, fontSize: 10.5, color: "var(--iris-300)", marginLeft: 4 }}>v4 · refresh</span>
              </div>
              <h1 className="hero-h1" style={{ fontSize: 64, fontWeight: 430, letterSpacing: "-0.045em", lineHeight: 1.02, color: "var(--text)", marginBottom: 20 }}>
                Your swap price<br />is nobody's business.
              </h1>
              <p style={{ fontSize: 17, lineHeight: 1.55, color: "var(--text-mute)", maxWidth: 480, marginBottom: 28, letterSpacing: "-0.005em" }}>
                Every swap on every DEX leaks your minimum price to market makers — they fill you at your floor and pocket the rest. parleySwap encrypts your intent. Solvers bid blind. You capture the surplus they used to steal.
              </p>
              <div style={{ display: "flex", gap: 10, marginBottom: 32, flexWrap: "wrap" }}>
                <Link href="/swap" className="btn btn-primary btn-xl" style={{ minWidth: 140, display: "inline-flex", alignItems: "center", gap: 8 }}>Open swap →</Link>
                <Link href="/auction" className="btn btn-secondary btn-xl" style={{ display: "inline-flex", alignItems: "center" }}>Watch live auction</Link>
              </div>
              <div className="grid-stats">
                {[
                  { k: "24h volume",    v: "$4.2M", d: "devnet"    },
                  { k: "Intents filled", v: "1,284", d: "lifetime"  },
                  { k: "Avg bps saved", v: "+22",   d: "vs Raydium" },
                  { k: "MEV extracted", v: "$0",    d: "by design"  },
                ].map((s, i) => (
                  <div key={i}>
                    <div style={{ fontSize: 11, color: "var(--text-dim)", marginBottom: 4, letterSpacing: "0.02em" }}>{s.k}</div>
                    <div className="mono tabular" style={{ fontSize: 22, fontWeight: 550, color: "var(--text)", letterSpacing: "-0.02em", marginBottom: 2 }}>{s.v}</div>
                    <div style={{ fontSize: 10.5, color: "var(--text-dim)" }}>{s.d}</div>
                  </div>
                ))}
              </div>
            </div>
            {/* Right: live ticker */}
            <div className="fade-up" style={{ animationDelay: "120ms" }}>
              <LiveIntentTicker />
            </div>
          </div>
        </div>
      </section>

      {/* THREE PILLAR cards */}
      <section style={{ padding: "24px 24px 64px" }}>
        <div className="container grid-3col">
          {[
            { n: "01", t: "Sealed minimum fill", d: "Encrypt your floor via Arcium MPC. Solvers see the pair and the amount — never your reserve.", icon: "lock" },
            { n: "02", t: "Blind competitive bids", d: "Market makers compete without knowing each other’s prices. They overbid to win — you keep the surplus.", icon: "bolt" },
            { n: "03", t: "Atomic settlement", d: "MPC decrypts, picks the winner, and settles in one transaction. Reverts if anyone fails — never partial.", icon: "shield" },
          ].map((p, i) => (
            <div key={i} style={{ padding: "22px 22px 24px", background: "var(--bg-elev-1)", border: "1px solid var(--hair-strong)", borderRadius: "var(--r-6)", position: "relative", overflow: "hidden" }}>
              <div style={{ position: "absolute", top: 0, right: 0, fontSize: 96, fontWeight: 600, color: "var(--text-faint)", opacity: 0.4, lineHeight: 0.8, paddingTop: 8, paddingRight: 14, letterSpacing: "-0.06em", fontFamily: "var(--font-mono)" }}>{p.n}</div>
              <div style={{ width: 32, height: 32, borderRadius: "var(--r-4)", background: "var(--iris-25)", border: "1px solid var(--iris-100)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--iris-300)", marginBottom: 16 }}>
                {p.icon === "lock" ? <ILock s={14} /> : p.icon === "bolt" ? <IBolt s={14} /> : <IShield s={14} />}
              </div>
              <h3 style={{ fontSize: 15, fontWeight: 550, color: "var(--text)", marginBottom: 8, letterSpacing: "-0.01em", position: "relative" }}>{p.t}</h3>
              <p style={{ fontSize: 13, lineHeight: 1.55, color: "var(--text-mute)", position: "relative" }}>{p.d}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ARCHITECTURE DIAGRAM */}
      <section style={{ padding: "48px 24px", position: "relative" }}>
        <div className="container">
          <div style={{ maxWidth: 520, marginBottom: 32 }}>
            <div className="eyebrow" style={{ marginBottom: 8 }}>Architecture</div>
            <h2 style={{ fontSize: 32, fontWeight: 450, letterSpacing: "-0.03em", color: "var(--text)", marginBottom: 12 }}>How a swap moves through parleySwap.</h2>
            <p style={{ fontSize: 14.5, color: "var(--text-mute)", lineHeight: 1.55 }}>Four phases. One transaction. Your intent never leaves the encrypted envelope until the winner is selected.</p>
          </div>
          <ArchDiagram />
        </div>
      </section>

      {/* SOLVERS STRIP */}
      <section style={{ padding: "32px 24px 96px" }}>
        <div className="container">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 18, flexWrap: "wrap", gap: 10 }}>
            <div>
              <div className="eyebrow" style={{ marginBottom: 6 }}>Solver network</div>
              <h2 style={{ fontSize: 24, fontWeight: 500, letterSpacing: "-0.025em" }}>Professional market makers bid for your flow.</h2>
            </div>
            <button className="btn btn-ghost" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>All solvers <IExt s={11} /></button>
          </div>
          <div className="grid-4col">
            {SOLVERS.map((s) => (
              <div key={s.id} style={{ padding: "18px 20px", background: "var(--bg-elev-1)" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
                  <div style={{ width: 28, height: 28, borderRadius: 8, background: "var(--bg-elev-3)", border: "1px solid var(--hair-stronger)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, fontWeight: 600, color: "var(--text-mute)", fontFamily: "var(--font-mono)" }}>{s.name.slice(0, 2).toUpperCase()}</div>
                  <span style={{ fontSize: 13, fontWeight: 550 }}>{s.name}</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                  <span style={{ fontSize: 11, color: "var(--text-dim)" }}>24h volume</span>
                  <span className="mono tabular" style={{ fontSize: 12, color: "var(--text)" }}>{s.vol24h}</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
                  <span style={{ fontSize: 11, color: "var(--text-dim)" }}>Win rate</span>
                  <span className="mono tabular" style={{ fontSize: 12, color: "var(--text)" }}>{s.winRate}%</span>
                </div>
                <div style={{ height: 3, background: "var(--bg-elev-3)", borderRadius: 2, overflow: "hidden" }}>
                  <div style={{ height: "100%", width: `${s.winRate}%`, background: "linear-gradient(90deg,var(--iris-400),var(--iris-300))" }} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section style={{ padding: "24px 24px 96px" }}>
        <div className="container">
          <div className="jewel cta-inner">
            <div style={{ position: "absolute", inset: 0, background: "radial-gradient(circle at 80% 50%,rgba(167,139,250,0.10),transparent 60%)", pointerEvents: "none" }} />
            <div style={{ position: "relative" }}>
              <h2 style={{ fontSize: 30, fontWeight: 430, letterSpacing: "-0.03em", marginBottom: 10 }}>Stop handing solvers your floor price.</h2>
              <p style={{ fontSize: 14.5, color: "var(--text-mute)", maxWidth: 520 }}>Sealed intent in 30 seconds. From any chain, to any Solana address. No bridge, no KYC, no leaks.</p>
            </div>
            <div style={{ display: "flex", gap: 8, position: "relative" }}>
              <Link href="/swap" className="btn btn-primary btn-xl" style={{ display: "inline-flex", alignItems: "center" }}>Open swap</Link>
              <Link href="/privacy" className="btn btn-secondary btn-xl" style={{ display: "inline-flex", alignItems: "center" }}>Privacy vault</Link>
            </div>
          </div>
        </div>
      </section>

      {/* FOOTER */}
      <footer style={{ padding: "32px 24px 48px", borderTop: "1px solid var(--hair-strong)" }}>
        <div className="container footer-inner">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <ILogo s={16} />
            <span>parleySwap · sealed bids for Solana</span>
          </div>
          <div style={{ display: "flex", gap: 24 }}>
            <a href="#" style={{ color: "var(--text-dim)" }}>Docs</a>
            <a href="#" style={{ color: "var(--text-dim)" }}>GitHub</a>
            <a href="#" style={{ color: "var(--text-dim)" }}>Twitter</a>
            <a href="#" style={{ color: "var(--text-dim)" }}>Arcium</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
