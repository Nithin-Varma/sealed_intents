"use client";

import React from "react";

const rows = [
  {
    problem: "Jito searchers see your swap before it lands and bundle around it",
    fix: "Intent is encrypted end-to-end — invisible to searchers until settled",
  },
  {
    problem: "Sandwich bots exploit the AMM's public price curve against you",
    fix: "Sealed-bid auction — no bot can see or front-run your order",
  },
  {
    problem: "AMM price impact moves the market against you on large swaps",
    fix: "Solvers compete for the best fill — you keep the difference",
  },
  {
    problem: "CEX custody means trusting a third party with your keys",
    fix: "Full self-custody, on-chain settlement via Solana programs",
  },
];

export default function PainPoints() {
  return (
    <section style={{ padding: "80px 28px", position: "relative" }}>
      <div style={{ maxWidth: 1000, margin: "0 auto" }}>
        <div style={{ textAlign: "center", marginBottom: 48 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: "#475569", letterSpacing: ".12em", textTransform: "uppercase", marginBottom: 12 }}>
            Why traders switch
          </div>
          <h2 style={{ fontSize: 34, fontWeight: 450, letterSpacing: "-.04em", color: "#f1f5f9", marginBottom: 12 }}>
            Every large swap you&apos;ve made<br />
            <span className="gt">has cost you more than you think</span>
          </h2>
          <p style={{ color: "#64748b", fontSize: 15, maxWidth: 520, margin: "0 auto" }}>
            High-volume traders lose an average of 0.3–1.2% per large trade to MEV, price impact, and sandwich attacks. parleySwap eliminates all of it.
          </p>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
          {/* Two separate column panels */}
          {/* Left (bad) column */}
          <div style={{ borderRadius: 12, overflow: "hidden", border: "1px solid rgba(239,68,68,.15)" }}>
            <div style={{ padding: "14px 20px", background: "rgba(239,68,68,.07)", display: "flex", alignItems: "center", gap: 8, borderBottom: "1px solid rgba(239,68,68,.12)" }}>
              <div style={{ width: 8, height: 8, borderRadius: "50%", background: "#ef4444" }} />
              <span style={{ fontSize: 12, fontWeight: 700, color: "#fca5a5", letterSpacing: ".06em", textTransform: "uppercase" }}>Traditional AMM / CEX</span>
            </div>
            {rows.map((r, i) => (
              <div
                key={i}
                style={{
                  padding: "16px 20px",
                  background: "rgba(239,68,68,.04)",
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 10,
                  borderBottom: i < rows.length - 1 ? "1px solid rgba(239,68,68,.08)" : "none",
                }}
              >
                <div style={{ width: 18, height: 18, borderRadius: "50%", background: "rgba(239,68,68,.15)", border: "1px solid rgba(239,68,68,.3)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, marginTop: 1 }}>
                  <svg width="8" height="8" viewBox="0 0 8 8" fill="none">
                    <path d="M2 2l4 4M6 2L2 6" stroke="#ef4444" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                </div>
                <span style={{ fontSize: 13.5, color: "#94a3b8", lineHeight: 1.5 }}>{r.problem}</span>
              </div>
            ))}
          </div>

          {/* Right (good) column */}
          <div style={{ borderRadius: 12, overflow: "hidden", border: "1px solid rgba(16,185,129,.15)" }}>
            <div style={{ padding: "14px 20px", background: "rgba(16,185,129,.07)", display: "flex", alignItems: "center", gap: 8, borderBottom: "1px solid rgba(16,185,129,.12)" }}>
              <div style={{ width: 8, height: 8, borderRadius: "50%", background: "#10b981" }} />
              <span style={{ fontSize: 12, fontWeight: 700, color: "#6ee7b7", letterSpacing: ".06em", textTransform: "uppercase" }}>parleySwap</span>
            </div>
            {rows.map((r, i) => (
              <div
                key={i}
                style={{
                  padding: "16px 20px",
                  background: "rgba(16,185,129,.04)",
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 10,
                  borderBottom: i < rows.length - 1 ? "1px solid rgba(16,185,129,.08)" : "none",
                }}
              >
                <div style={{ width: 18, height: 18, borderRadius: "50%", background: "rgba(16,185,129,.15)", border: "1px solid rgba(16,185,129,.3)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, marginTop: 1 }}>
                  <svg width="8" height="8" viewBox="0 0 8 8" fill="none">
                    <path d="M1.5 4l2 2 3-3" stroke="#10b981" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </div>
                <span style={{ fontSize: 13.5, color: "#d1fae5", lineHeight: 1.5 }}>{r.fix}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
