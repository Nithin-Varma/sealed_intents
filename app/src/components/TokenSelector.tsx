"use client";

import { useState, useRef, useEffect } from "react";
import { Token, TOKENS } from "@/lib/data";
import { DevnetToken, DEVNET_TOKENS } from "@/lib/tokens";
import { IChev, ISearch } from "./Icons";
import { fmtBal } from "@/lib/useTokenBalances";

/* ── TokenIcon ── */
export function TokenIcon({ tok, size = 24 }: { tok: DevnetToken | Token | string; size?: number }) {
  let sym: string;
  let color: string;

  if (typeof tok === "string") {
    const found = DEVNET_TOKENS.find((t) => t.symbol === tok) ?? TOKENS.find((t) => t.symbol === tok);
    sym   = tok;
    color = found?.color ?? "#6366f1";
  } else {
    sym   = tok.symbol;
    color = tok.color;
  }

  return (
    <div style={{
      width: size, height: size, borderRadius: "50%", flexShrink: 0,
      background: `linear-gradient(135deg,${color}28,${color}10)`,
      border: `1px solid ${color}40`,
      display: "flex", alignItems: "center", justifyContent: "center",
      fontSize: size * 0.36, fontWeight: 600, color,
      letterSpacing: "-0.02em", fontFamily: "var(--font-mono)",
    }}>
      {sym.slice(0, 1)}
    </div>
  );
}

interface TokenSelectorProps {
  token: Token;
  onSelect: (t: Token) => void;
  align?: "left" | "right";
  balances?: Record<string, string>;
}

export default function TokenSelector({ token, onSelect, align = "left", balances }: TokenSelectorProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  const filtered = TOKENS.filter((t) =>
    !search ||
    t.symbol.toLowerCase().includes(search.toLowerCase()) ||
    t.name.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div ref={ref} style={{ position: "relative", flexShrink: 0 }}>
      <button
        onClick={() => setOpen((o) => !o)}
        style={{
          display: "flex", alignItems: "center", gap: 8, height: 36, padding: "0 10px 0 6px",
          background: "var(--bg-elev-3)",
          border: `1px solid ${open ? "var(--hair-focus)" : "var(--hair-strong)"}`,
          borderRadius: "var(--r-3)", cursor: "pointer", transition: "border-color 200ms",
        }}
      >
        <TokenIcon tok={token} size={22} />
        <span style={{ fontWeight: 550, fontSize: 13.5, color: "var(--text)" }}>{token.symbol}</span>
        <IChev s={10} r={open ? 180 : 0} />
      </button>

      {open && (
        <div
          className="fade-up"
          style={{
            position: "absolute", top: 42, [align]: 0,
            width: 260, background: "var(--bg-elev-2)",
            border: "1px solid var(--hair-stronger)",
            borderRadius: "var(--r-5)", padding: 4, zIndex: 80,
            boxShadow: "0 20px 60px rgba(0,0,0,0.6)",
            animationDuration: "180ms",
          }}
        >
          <div style={{ padding: "4px 8px 8px", display: "flex", alignItems: "center", gap: 6, borderBottom: "1px solid var(--hair)" }}>
            <ISearch s={12} />
            <input
              className="input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ height: 28, border: "none", background: "transparent", padding: 0, fontSize: 12.5 }}
              placeholder="Search token or paste address"
            />
          </div>
          <div style={{ maxHeight: 280, overflowY: "auto", padding: "4px 0" }}>
            {filtered.map((t) => {
              const bal = fmtBal(balances?.[t.symbol] ?? t.bal);
              return (
                <button
                  key={t.symbol}
                  onClick={() => { onSelect(t); setOpen(false); setSearch(""); }}
                  style={{
                    display: "flex", alignItems: "center", gap: 10, width: "100%",
                    padding: "8px 8px", background: "transparent", border: "none",
                    borderRadius: "var(--r-2)", cursor: "pointer", transition: "background 120ms",
                  }}
                  onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => { e.currentTarget.style.background = "var(--bg-elev-3)"; }}
                  onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => { e.currentTarget.style.background = "transparent"; }}
                >
                  <TokenIcon tok={t} size={26} />
                  <div style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
                    <div style={{ fontSize: 13, fontWeight: 550, color: "var(--text)" }}>{t.symbol}</div>
                    <div style={{ fontSize: 11, color: "var(--text-dim)" }}>{t.name}</div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div className="mono tabular" style={{ fontSize: 12, color: "var(--text-mute)" }}>{bal}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
