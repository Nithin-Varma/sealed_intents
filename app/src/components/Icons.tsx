"use client";

import { Token } from "@/lib/data";

export function ILock({ s = 13, c = "#A855F7" }: { s?: number; c?: string }) {
  return (
    <svg width={s} height={s} viewBox="0 0 16 16" fill="none">
      <rect x="3" y="7" width="10" height="8" rx="2" fill={c} fillOpacity=".18" stroke={c} strokeWidth="1.5" />
      <path d="M5 7V5a3 3 0 016 0v2" stroke={c} strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="8" cy="11" r="1.5" fill={c} />
    </svg>
  );
}

export function IShield({ s = 16, c = "#A855F7" }: { s?: number; c?: string }) {
  return (
    <svg width={s} height={s} viewBox="0 0 16 16" fill="none">
      <path d="M8 2L3 4.5V8c0 3 2.5 5 5 6 2.5-1 5-3 5-6V4.5L8 2z" fill={c} fillOpacity=".18" stroke={c} strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M5.5 8l1.5 1.5 3-3" stroke={c} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IChev({ s = 11, c = "#64748b" }: { s?: number; c?: string }) {
  return (
    <svg width={s} height={s} viewBox="0 0 12 12" fill="none">
      <path d="M3 4.5l3 3 3-3" stroke={c} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IArrow() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
      <path d="M9 3.5v11M5.5 11l3.5 3.5 3.5-3.5M12.5 7L9 3.5 5.5 7" stroke="white" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function TIcon({ t, sz = 24 }: { t: Token; sz?: number }) {
  return (
    <div
      style={{
        width: sz,
        height: sz,
        borderRadius: "50%",
        background: t.bg,
        border: `1.5px solid ${t.color}50`,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: sz * 0.34,
        fontWeight: 700,
        color: t.color,
        flexShrink: 0,
      }}
    >
      {t.symbol.slice(0, 2)}
    </div>
  );
}
