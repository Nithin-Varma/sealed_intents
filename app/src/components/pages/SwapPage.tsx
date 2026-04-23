"use client";

import { useState, useEffect } from "react";
import SwapCard from "@/components/SwapCard";
import { FeedItem, FEED_INIT } from "@/lib/data";

interface SwapPageProps {
  connected: boolean;
  setPage: (p: string) => void;
}

export default function SwapPage({ connected, setPage }: SwapPageProps) {
  const [items, setItems] = useState<FeedItem[]>(FEED_INIT);
  const [newIdx, setNewIdx] = useState<number | null>(null);

  useEffect(() => {
    const addrs = ["5pTy...8fGh", "2mVx...4kBn", "Qr7j...9wLs", "8cNd...3hPq"];
    const pairs: [string, string][] = [["SOL", "USDC"], ["USDC", "SOL"], ["JTO", "USDC"], ["SOL", "WIF"]];

    const t = setInterval(() => {
      const [s, b] = pairs[Math.floor(Math.random() * pairs.length)];
      const a = (Math.random() * 500 + 10).toFixed(s === "SOL" ? 2 : 0);
      setItems((p) => [
        { addr: addrs[Math.floor(Math.random() * addrs.length)], sell: `${a} ${s}`, buy: b, ago: "now" },
        ...p.slice(0, 6),
      ]);
      setNewIdx(0);
      setTimeout(() => setNewIdx(null), 500);
    }, 3000);

    return () => clearInterval(t);
  }, []);

  return (
    <div className="dot-grid" style={{ minHeight: "calc(100vh - 58px)", padding: "44px 28px 70px" }}>
      <div style={{ maxWidth: 1160, margin: "0 auto", display: "flex", gap: 28, justifyContent: "center", alignItems: "flex-start", flexWrap: "wrap" }}>

        <SwapCard connected={connected} setPage={setPage} />

        {/* Live feed */}
        <div className="glass" style={{ borderRadius: 20, padding: 18, width: "100%", maxWidth: 290 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 14 }}>
            <div style={{ width: 7, height: 7, borderRadius: "50%", background: "#10B981" }} className="pdot" />
            <span style={{ fontWeight: 700, fontSize: 12.5, color: "#f1f5f9" }}>Live Activity</span>
          </div>

          {items.map((it, i) => (
            <div
              key={i}
              className={i === newIdx ? "bslide" : ""}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 9,
                padding: "9px 0",
                borderBottom: "1px solid rgba(255,255,255,.04)",
                opacity: Math.max(0.35, 1 - i * 0.1),
              }}
            >
              <div
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: "50%",
                  background: `hsl(${it.addr.charCodeAt(0) * 13 % 360},45%,16%)`,
                  border: "1px solid rgba(255,255,255,.07)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 9,
                  color: "#94a3b8",
                  flexShrink: 0,
                  fontFamily: "JetBrains Mono, monospace",
                }}
              >
                {it.addr.slice(0, 2)}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 11.5, color: "#f1f5f9", fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                  {it.sell} → {it.buy}
                </div>
                <div style={{ fontSize: 10, color: "#475569", fontFamily: "JetBrains Mono, monospace" }}>{it.addr}</div>
              </div>
              <span style={{ fontSize: 10, color: "#475569" }}>{it.ago}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
