"use client";

import React, { useState, useEffect } from "react";
import SwapCard from "@/components/SwapCard";
import PainPoints from "@/components/PainPoints";
import ArchDiagram from "@/components/ArchDiagram";
import HowItWorks from "@/components/HowItWorks";
import { IShield } from "@/components/Icons";

function useCount(target: number, dur = 1600, delay = 0) {
  const [v, setV] = useState(0);
  useEffect(() => {
    const t0 = setTimeout(() => {
      const s = performance.now();
      const frame = (now: number) => {
        const p = Math.min((now - s) / dur, 1);
        const e = 1 - Math.pow(1 - p, 3);
        setV(Math.floor(e * target));
        if (p < 1) requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    }, delay);
    return () => clearTimeout(t0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return v;
}

interface HomePageProps {
  setPage: (p: string) => void;
  connected: boolean;
}

export default function HomePage({ setPage, connected }: HomePageProps) {
  const v1 = useCount(4200, 1600, 400);
  const v2 = useCount(1284, 1600, 560);
  const v3 = useCount(47,   1200, 720);
  const v4 = useCount(0,    800,  900);

  const stats = [
    { v: `$${(v1 / 1000).toFixed(1)}M`, l: "24h Volume" },
    { v: v2.toLocaleString(),            l: "Intents Settled" },
    { v: String(v3),                     l: "Active Solvers" },
    { v: `${v4}%`,                       l: "MEV Extracted" },
  ];

  return (
    <div>
      {/* ── HERO ── */}
      <div style={{ position: "relative", overflow: "hidden", padding: "70px 28px 80px", borderBottom: "1px solid rgba(255,255,255,.04)" }}>
        <div className="grid-bg" style={{ position: "absolute", inset: 0, opacity: 1 }} />
        <div className="orb ob1" />
        <div className="orb ob2" />
        <div className="orb ob3" />
        <div style={{ position: "absolute", inset: 0, background: "radial-gradient(ellipse 80% 60% at 60% 40%,transparent 20%,rgba(8,11,20,.7) 100%)", pointerEvents: "none" }} />

        <div style={{ maxWidth: 1160, margin: "0 auto", position: "relative", zIndex: 2 }}>
          <div style={{ display: "flex", gap: 140, alignItems: "center", flexWrap: "wrap", justifyContent: "center" }}>

            {/* LEFT: Copy */}
            <div style={{ flex: "2 1 500px", maxWidth: 580 }}>
              <div className="fu" style={{ animationDelay: ".05s", display: "inline-flex", alignItems: "center", gap: 7, background: "rgba(124,58,237,.1)", border: "1px solid rgba(124,58,237,.28)", borderRadius: 20, padding: "6px 14px", marginBottom: 24 }}>
                <IShield s={11} c="#a78bfa" />
                <span style={{ fontSize: 11, color: "#a78bfa", fontWeight: 600, letterSpacing: ".03em" }}>Dark Pool DEX · Powered by Arcium MPC</span>
              </div>

              <h1 className="fu" style={{ animationDelay: ".1s",  fontWeight: 350, letterSpacing: "-.055em", lineHeight: 1.04, marginBottom: 22 }}>
                <span style={{ color: "#f1f5f9", fontSize: 58 }} >Your large trade</span><br />
                <span style={{ color: "#f1f5f9" , fontSize: 58}}>deserves better than</span><br />
                <span className="gt" style={{fontSize: 58, fontWeight: 550}}>a public pool.</span>
              </h1>

              <p className="fu" style={{ animationDelay: ".18s", fontSize: 15.5, color: "#64748b", lineHeight: 1.7, maxWidth: 480, marginBottom: 16 }}>
                Large swaps on Solana AMMs expose you to Jito sandwich attacks, price impact, and searcher front-running. parleySwap encrypts your intent and runs a sealed-bid auction among solvers — completely off the public execution path.
              </p>
              <p className="fu" style={{ animationDelay: ".22s", fontSize: 15.5, color: "#94a3b8", lineHeight: 1.65, maxWidth: 480, marginBottom: 32 }}>
                <span style={{ color: "#c4b5fd", fontWeight: 600 }}>CEX-quality execution.</span> Full self-custody. No Jito MEV, no sandwich risk.
              </p>

              <div className="fu" style={{ animationDelay: ".28s", display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 40 }}>
                <button onClick={() => setPage("swap")} className="btn-p" style={{ padding: "13px 28px", borderRadius: 13, fontSize: 14.5 }}>
                  Start Swapping →
                </button>
                <button onClick={() => setPage("home")} className="btn-o" style={{ padding: "13px 22px", borderRadius: 13, fontSize: 14 }}>
                  See How It Works
                </button>
              </div>

              {/* Trust badges */}
              <div className="fu" style={{ animationDelay: ".34s", display: "flex", gap: 14, flexWrap: "wrap" }}>
                {["Self-custody", "Zero MEV", "Sealed Bids", "Atomic Settlement"].map((b) => (
                  <div key={b} style={{ display: "flex", alignItems: "center", gap: 5 }}>
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                      <path d="M2 6l2.5 2.5 5.5-5" stroke="#10b981" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    <span style={{ fontSize: 12, color: "#64748b", fontWeight: 500 }}>{b}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* RIGHT: Swap card */}
            <div className="fu" style={{ animationDelay: ".2s", flex: "0 0 auto", width: "100%", maxWidth: 420 }}>
              <SwapCard connected={connected} setPage={setPage} compact />
            </div>
          </div>

          {/* Stats strip */}
          <div className="fu glass" style={{ animationDelay: ".4s", marginTop: 56, borderRadius: 16, padding: "18px 8px", display: "flex", justifyContent: "center", gap: 0, flexWrap: "wrap" }}>
            {stats.map((s, i, a) => (
              <React.Fragment key={s.l}>
                <div style={{ textAlign: "center", padding: "0 28px" }}>
                  <div style={{ fontSize: 24, fontWeight: 800, letterSpacing: "-.03em", color: "#f1f5f9", fontFamily: "JetBrains Mono, monospace" }} className="canim">
                    {s.v}
                  </div>
                  <div style={{ fontSize: 11.5, color: "#475569", marginTop: 3, fontWeight: 500 }}>{s.l}</div>
                </div>
                {i < a.length - 1 && <div style={{ width: 1, background: "rgba(255,255,255,.06)", alignSelf: "center", height: 30 }} />}
              </React.Fragment>
            ))}
          </div>
        </div>
      </div>

      {/* ── PAIN POINTS ── */}
      <PainPoints />

      <div style={{ height: 1 }} className="sec-div" />

      {/* ── ARCHITECTURE DIAGRAM ── */}
      <section style={{ padding: "80px 28px" }}>
        <div style={{ maxWidth: 1040, margin: "0 auto" }}>
          <div style={{ textAlign: "center", marginBottom: 40 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: "#475569", letterSpacing: ".12em", textTransform: "uppercase", marginBottom: 12 }}>Architecture</div>
            <h2 style={{ fontSize: 30, fontWeight: 800, letterSpacing: "-.04em", color: "#f1f5f9", marginBottom: 10 }}>How a sealed-bid swap flows</h2>
            <p style={{ color: "#64748b", fontSize: 14, maxWidth: 500, margin: "0 auto" }}>
              Every piece of information is encrypted or cryptographically sealed at each stage. No single party can learn anything they shouldn&apos;t.
            </p>
          </div>
          <div className="glass-d" style={{ borderRadius: 20, padding: "28px 20px 20px", border: "1px solid rgba(255,255,255,.06)" }}>
            <ArchDiagram />
          </div>
          {/* Legend */}
          <div style={{ display: "flex", justifyContent: "center", gap: 28, marginTop: 16, flexWrap: "wrap" }}>
            {[
              { c: "#a78bfa", l: "Encrypted intent flow" },
              { c: "#22d3ee", l: "Sealed solver bids" },
              { c: "#34d399", l: "Settlement & payout" },
            ].map((l) => (
              <div key={l.l} style={{ display: "flex", alignItems: "center", gap: 7 }}>
                <div style={{ width: 24, height: 2, background: l.c, borderRadius: 1 }} />
                <span style={{ fontSize: 11.5, color: "#64748b" }}>{l.l}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <div style={{ height: 1 }} className="sec-div" />

      {/* ── HOW IT WORKS ── */}
      <HowItWorks />
    </div>
  );
}
