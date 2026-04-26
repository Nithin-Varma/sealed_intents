"use client";

import { useState, useRef, useEffect } from "react";
import { Token, TOKENS } from "@/lib/data";
import { IChev, TIcon } from "./Icons";
import { fmtBal } from "@/lib/useTokenBalances";

interface TokenSelectorProps {
  token: Token;
  onSelect: (t: Token) => void;
  align?: "left" | "right";
  /** Live balances keyed by symbol — overrides the static t.bal when present */
  balances?: Record<string, string>;
}

export default function TokenSelector({ token, onSelect, align = "left", balances }: TokenSelectorProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  return (
    <div ref={ref} style={{ position: "relative", flexShrink: 0 }}>
      <button
        onClick={() => setOpen((o) => !o)}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 7,
          background: "rgba(8,11,20,.65)",
          border: `1px solid ${open ? "rgba(124,58,237,.5)" : "rgba(255,255,255,.08)"}`,
          borderRadius: 12,
          padding: "8px 11px",
          cursor: "pointer",
          fontFamily: "Inter, sans-serif",
          transition: "border-color .2s",
        }}
      >
        <TIcon t={token} sz={22} />
        <span style={{ color: "#f1f5f9", fontWeight: 700, fontSize: 14.5 }}>{token.symbol}</span>
        <IChev />
      </button>

      {open && (
        <div
          className="fu"
          style={{
            position: "absolute",
            top: "calc(100% + 8px)",
            [align]: 0,
            width: 212,
            borderRadius: 14,
            padding: 6,
            zIndex: 60,
            background: "rgba(10,14,26,.97)",
            backdropFilter: "blur(32px)",
            WebkitBackdropFilter: "blur(32px)",
            border: "1px solid rgba(255,255,255,.1)",
            boxShadow: "0 24px 48px rgba(0,0,0,.85)",
            animationDuration: ".2s",
          }}
        >
          {TOKENS.map((t) => {
            const bal = fmtBal(balances?.[t.symbol] ?? t.bal);
            return (
              <div
                key={t.symbol}
                className="trow"
                onClick={() => {
                  onSelect(t);
                  setOpen(false);
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: "9px 10px",
                  borderRadius: 8,
                  cursor: "pointer",
                  transition: "background .15s",
                }}
              >
                <TIcon t={t} sz={28} />
                <div>
                  <div style={{ color: "#f1f5f9", fontWeight: 600, fontSize: 13 }}>{t.symbol}</div>
                  <div style={{ color: "#475569", fontSize: 11 }}>{t.name}</div>
                </div>
                <div
                  style={{
                    marginLeft: "auto",
                    color: bal === "0" || bal === "0.00" ? "#334155" : "#64748b",
                    fontSize: 11,
                    fontFamily: "JetBrains Mono, monospace",
                  }}
                >
                  {bal}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
