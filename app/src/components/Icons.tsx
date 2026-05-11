"use client";

/* ── ParleySwap v4 Icons — hairline 1.5px, currentColor ── */

export function ILogo({ s = 24 }: { s?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none">
      <path d="M5 5h9a4 4 0 014 4v0a4 4 0 01-4 4H8l-3 3V5z" stroke="url(#lg1)" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M10 11h9a4 4 0 014 4v0a4 4 0 01-4 4h-6l-3 3V11z" stroke="url(#lg2)" strokeWidth="1.5" strokeLinejoin="round" />
      <defs>
        <linearGradient id="lg1" x1="0" y1="0" x2="24" y2="24">
          <stop stopColor="#A78BFA" />
          <stop offset="1" stopColor="#7048E8" />
        </linearGradient>
        <linearGradient id="lg2" x1="0" y1="0" x2="24" y2="24">
          <stop stopColor="#A78BFA" stopOpacity="0.6" />
          <stop offset="1" stopColor="#7048E8" stopOpacity="0.4" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export function ILock({ s = 14, r = 0, c }: { s?: number; r?: number; c?: string }) {
  return (
    <svg width={s} height={s} viewBox="0 0 14 14" fill="none" style={{ transform: `rotate(${r}deg)`, color: c }}>
      <rect x="3" y="6" width="8" height="6.5" rx="1.5" stroke={c ?? "currentColor"} strokeWidth="1.3" />
      <path d="M4.5 6V4.5a2.5 2.5 0 015 0V6" stroke={c ?? "currentColor"} strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

export function IShield({ s = 14, r = 0 }: { s?: number; r?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 14 14" fill="none" style={{ transform: `rotate(${r}deg)` }}>
      <path d="M7 1.5L2.5 3v3.5c0 2.8 2 4.8 4.5 5.5 2.5-0.7 4.5-2.7 4.5-5.5V3L7 1.5z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  );
}

export function IArrow({ s = 14, r = 0 }: { s?: number; r?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 14 14" fill="none" style={{ transform: `rotate(${r}deg)`, transition: "transform 360ms cubic-bezier(0.22,0.61,0.36,1)" }}>
      <path d="M7 2.5v9M3.5 8L7 11.5 10.5 8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IChev({ s = 10, r = 0 }: { s?: number; r?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 10 10" fill="none" style={{ transform: `rotate(${r}deg)`, transition: "transform 200ms" }}>
      <path d="M2.5 3.75L5 6.25l2.5-2.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ISparkle({ s = 14, r = 0 }: { s?: number; r?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 14 14" fill="none" style={{ transform: `rotate(${r}deg)` }}>
      <path d="M7 1.5l1 3.5 3.5 1-3.5 1L7 10.5 6 6 2.5 5 6 4 7 1.5z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  );
}

export function ISearch({ s = 14, r = 0 }: { s?: number; r?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 14 14" fill="none" style={{ transform: `rotate(${r}deg)` }}>
      <circle cx="6.5" cy="6.5" r="4" stroke="currentColor" strokeWidth="1.3" />
      <path d="M9.5 9.5l2.5 2.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

export function IPlus({ s = 12, r = 0 }: { s?: number; r?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 12 12" fill="none" style={{ transform: `rotate(${r}deg)` }}>
      <path d="M6 2.5v7M2.5 6h7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

export function IExt({ s = 11, r = 0 }: { s?: number; r?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 11 11" fill="none" style={{ transform: `rotate(${r}deg)` }}>
      <path d="M4 2.5H2.5v6H8.5V7M5 6L9 2M9 2v3M9 2H6" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IRefresh({ s = 12, r = 0 }: { s?: number; r?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 12 12" fill="none" style={{ transform: `rotate(${r}deg)` }}>
      <path d="M2.5 6a3.5 3.5 0 016-2.5M9.5 6a3.5 3.5 0 01-6 2.5M9 2.5v2h-2M3 9.5v-2h2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ICopy({ s = 12, r = 0 }: { s?: number; r?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 12 12" fill="none" style={{ transform: `rotate(${r}deg)` }}>
      <rect x="3.5" y="3.5" width="6" height="6" rx="1" stroke="currentColor" strokeWidth="1.2" />
      <path d="M2 7.5V2.5C2 2.22 2.22 2 2.5 2h5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

export function ICheck({ s = 12, r = 0 }: { s?: number; r?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 12 12" fill="none" style={{ transform: `rotate(${r}deg)` }}>
      <path d="M2.5 6.5L5 9l4.5-5.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IX({ s = 10, r = 0 }: { s?: number; r?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 10 10" fill="none" style={{ transform: `rotate(${r}deg)` }}>
      <path d="M2.5 2.5l5 5M7.5 2.5l-5 5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

export function IDots({ s = 12, r = 0 }: { s?: number; r?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 12 12" fill="none" style={{ transform: `rotate(${r}deg)` }}>
      <circle cx="2" cy="6" r="1" fill="currentColor" />
      <circle cx="6" cy="6" r="1" fill="currentColor" />
      <circle cx="10" cy="6" r="1" fill="currentColor" />
    </svg>
  );
}

export function IFilter({ s = 12, r = 0 }: { s?: number; r?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 12 12" fill="none" style={{ transform: `rotate(${r}deg)` }}>
      <path d="M2 3h8M3.5 6h5M5 9h2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

export function IEye({ s = 12, r = 0 }: { s?: number; r?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 12 12" fill="none" style={{ transform: `rotate(${r}deg)` }}>
      <path d="M1.5 6s1.5-3 4.5-3 4.5 3 4.5 3-1.5 3-4.5 3-4.5-3-4.5-3z" stroke="currentColor" strokeWidth="1.2" />
      <circle cx="6" cy="6" r="1.5" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

export function IEyeOff({ s = 12, r = 0 }: { s?: number; r?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 12 12" fill="none" style={{ transform: `rotate(${r}deg)` }}>
      <path d="M2 2l8 8M4 4.5C2.5 5.5 1.5 7 1.5 7s1.5 3 4.5 3c1 0 1.8-0.3 2.5-0.7M7 3.5c-0.3-0.1-0.6-0.1-1-0.1-3 0-4.5 3-4.5 3 0 0 0.3 0.6 1 1.3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

export function IWallet({ s = 14, r = 0 }: { s?: number; r?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 14 14" fill="none" style={{ transform: `rotate(${r}deg)` }}>
      <rect x="1.5" y="3" width="11" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="9.5" cy="7" r="0.8" fill="currentColor" />
    </svg>
  );
}

export function IBolt({ s = 12, r = 0 }: { s?: number; r?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 12 12" fill="none" style={{ transform: `rotate(${r}deg)` }}>
      <path d="M6.5 1L3 7h3l-0.5 4L9 5H6l0.5-4z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  );
}

export function IClock({ s = 12, r = 0 }: { s?: number; r?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 12 12" fill="none" style={{ transform: `rotate(${r}deg)` }}>
      <circle cx="6" cy="6" r="4.5" stroke="currentColor" strokeWidth="1.2" />
      <path d="M6 3.5V6l1.5 1" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

/* ── Primitive components ── */

export function PulseDot({ color = "var(--pos)", size = 6 }: { color?: string; size?: number }) {
  return (
    <div style={{ position: "relative", width: size, height: size, flexShrink: 0 }}>
      <div style={{ position: "absolute", inset: 0, borderRadius: "50%", background: color, zIndex: 1 }} />
      <div style={{ position: "absolute", inset: 0, borderRadius: "50%", background: color, opacity: 0.5, animation: "pulseDot 2s ease-out infinite" }} />
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const M: Record<string, { c: string; bg: string; br: string; l: string; dot: boolean; pulse: boolean }> = {
    open:      { c: "#6BB4FF", bg: "rgba(107,180,255,0.10)", br: "rgba(107,180,255,0.22)", l: "Open",      dot: true,  pulse: true  },
    computing: { c: "var(--iris-300)", bg: "var(--iris-25)", br: "var(--iris-100)", l: "Computing", dot: true,  pulse: true  },
    settled:   { c: "var(--pos)",      bg: "var(--pos-dim)", br: "rgba(74,222,128,0.22)", l: "Settled",   dot: false, pulse: false },
    executed:  { c: "var(--pos)",      bg: "var(--pos-dim)", br: "rgba(74,222,128,0.22)", l: "Executed",  dot: false, pulse: false },
    failed:    { c: "var(--neg)",      bg: "var(--neg-dim)", br: "rgba(244,113,116,0.22)", l: "Failed",    dot: false, pulse: false },
  };
  const m = M[status] ?? { c: "var(--text-mute)", bg: "var(--bg-elev-2)", br: "var(--hair-strong)", l: status, dot: false, pulse: false };
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, height: 22, padding: "0 9px", borderRadius: 999, background: m.bg, border: `1px solid ${m.br}`, fontSize: 11, fontWeight: 500, color: m.c, whiteSpace: "nowrap" }}>
      {m.dot && (m.pulse ? <PulseDot color={m.c} size={5} /> : <div style={{ width: 5, height: 5, borderRadius: "50%", background: m.c }} />)}
      {m.l}
    </span>
  );
}

/* ── Legacy compat for existing code ── */
export function TIcon({ t, sz = 24 }: { t: { symbol: string; color: string; bg: string }; sz?: number }) {
  return (
    <div style={{
      width: sz, height: sz, borderRadius: "50%",
      background: t.bg, border: `1.5px solid ${t.color}50`,
      display: "flex", alignItems: "center", justifyContent: "center",
      fontSize: sz * 0.34, fontWeight: 700, color: t.color, flexShrink: 0,
    }}>
      {t.symbol.slice(0, 2)}
    </div>
  );
}
