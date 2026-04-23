"use client";

import { useState } from "react";
import { MOCK_INTENTS, Intent } from "@/lib/data";
import { ILock } from "@/components/Icons";

const STATUS_LABELS: Record<string, { c: string; bg: string; b: string; l: string; dot: boolean }> = {
  open:      { c: "#22d3ee", bg: "rgba(6,182,212,.1)",   b: "rgba(6,182,212,.25)",   l: "Open",      dot: true },
  computing: { c: "#a855f7", bg: "rgba(124,58,237,.1)",  b: "rgba(124,58,237,.25)",  l: "Computing", dot: true },
  settled:   { c: "#10b981", bg: "rgba(16,185,129,.1)",  b: "rgba(16,185,129,.25)",  l: "Settled",   dot: false },
  executed:  { c: "#34d399", bg: "rgba(16,185,129,.07)", b: "rgba(16,185,129,.18)",  l: "Executed",  dot: false },
  failed:    { c: "#f87171", bg: "rgba(239,68,68,.09)",  b: "rgba(239,68,68,.22)",   l: "Failed",    dot: false },
};

function Badge({ status }: { status: string }) {
  const m = STATUS_LABELS[status] ?? { c: "#64748b", bg: "transparent", b: "transparent", l: status, dot: false };
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "3px 10px", borderRadius: 20, background: m.bg, border: `1px solid ${m.b}`, fontSize: 11, fontWeight: 600, color: m.c, whiteSpace: "nowrap" }}>
      {m.dot && (
        <div style={{ width: 5, height: 5, borderRadius: "50%", background: m.c }} className={status === "computing" ? "pdot" : ""} />
      )}
      {m.l}
    </span>
  );
}

const FILTERS = ["all", "open", "computing", "settled", "executed", "failed"];

export default function MyIntentsPage() {
  const [filter, setFilter] = useState("all");

  const filtered: Intent[] =
    filter === "all" ? MOCK_INTENTS : MOCK_INTENTS.filter((i) => i.status === filter);

  const cols = ["Intent ID", "Sell", "Buy", "Min Fill", "Status", "Time", "Fill"];

  return (
    <div className="dot-grid" style={{ minHeight: "calc(100vh - 58px)", padding: "44px 28px 70px" }}>
      <div style={{ maxWidth: 900, margin: "0 auto" }}>
        <div style={{ marginBottom: 26 }}>
          <h2 style={{ fontSize: 24, fontWeight: 800, letterSpacing: "-.04em", color: "#f1f5f9", marginBottom: 3 }}>My Intents</h2>
          <p style={{ color: "#64748b", fontSize: 13.5 }}>Track your sealed-bid swap history</p>
        </div>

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
            </button>
          ))}
        </div>

        {/* Table */}
        <div className="glass-d" style={{ borderRadius: 18, overflow: "hidden" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ borderBottom: "1px solid rgba(255,255,255,.05)" }}>
                {cols.map((h) => (
                  <th key={h} style={{ padding: "12px 16px", textAlign: "left", fontSize: 10.5, fontWeight: 600, color: "#475569", letterSpacing: ".07em", textTransform: "uppercase" }}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map((intent) => {
                const isActive = intent.status === "open" || intent.status === "computing";
                return (
                  <tr key={intent.id} className="trow" style={{ borderBottom: "1px solid rgba(255,255,255,.03)", transition: "background .15s" }}>
                    <td style={{ padding: "13px 16px", fontFamily: "JetBrains Mono, monospace", fontSize: 12, color: "#a78bfa" }}>{intent.id}</td>
                    <td style={{ padding: "13px 16px", fontFamily: "JetBrains Mono, monospace", fontSize: 12.5, color: "#f1f5f9" }}>{intent.sell}</td>
                    <td style={{ padding: "13px 16px", fontFamily: "JetBrains Mono, monospace", fontSize: 12.5, color: "#94a3b8" }}>{intent.buy}</td>
                    <td style={{ padding: "13px 16px", fontSize: 12 }}>
                      <span style={{ display: "flex", alignItems: "center", gap: 4, color: isActive ? "#334155" : "#94a3b8" }}>
                        <ILock s={10} />
                        {isActive ? "encrypted" : intent.minFill}
                      </span>
                    </td>
                    <td style={{ padding: "13px 16px" }}><Badge status={intent.status} /></td>
                    <td style={{ padding: "13px 16px", fontSize: 12, color: "#64748b", fontFamily: "JetBrains Mono, monospace" }}>{intent.time}</td>
                    <td style={{ padding: "13px 16px", fontFamily: "JetBrains Mono, monospace", fontSize: 12.5, color: intent.fill && intent.fill !== "—" ? "#10b981" : "#334155" }}>
                      {intent.fill ?? "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {filtered.length === 0 && (
            <div style={{ padding: 48, textAlign: "center", color: "#475569", fontSize: 13 }}>No intents found.</div>
          )}
        </div>
      </div>
    </div>
  );
}
