"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { useAnchorWallet } from "@solana/wallet-adapter-react";
import {
  ILock, ISearch, IEye, IEyeOff, IRefresh, IFilter,
  IArrow, IExt, IX, PulseDot, StatusBadge,
} from "@/components/Icons";
import { fetchUserIntents, OnChainIntent, IntentStatus } from "@/lib/programClient";
import { tokenByMint, fromBaseUnits } from "@/lib/tokens";
import { useUmbra } from "@/lib/useUmbra";
import { useIsMobile } from "@/lib/useIsMobile";

function mapStatus(s: IntentStatus): string {
  if (s === "biddingClosed" || s === "determining") return "computing";
  return s;
}

function fmtTime(endTime: number, status: string): string {
  const now  = Math.floor(Date.now() / 1000);
  const diff = endTime - now;
  if (status === "open" && diff > 0) return `${diff}s left`;
  const ago = now - endTime;
  if (ago < 60)    return `${ago}s ago`;
  if (ago < 3600)  return `${Math.floor(ago / 60)}m ago`;
  if (ago < 86400) return `${Math.floor(ago / 3600)}h ago`;
  return `${Math.floor(ago / 86400)}d ago`;
}

function abbrev(pda: string) {
  return `${pda.slice(0, 4)}…${pda.slice(-4)}`;
}

/* ── Progress timeline (5 segments) ── */
function ProgressTimeline({ status }: { status: string }) {
  const idx = status === "open" ? 2 : status === "computing" ? 3 : (status === "executed" || status === "settled") ? 5 : status === "failed" ? 3 : 0;
  return (
    <div style={{ display: "flex", gap: 2, alignItems: "center", minWidth: 70 }}>
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} style={{ flex: 1, height: 2, borderRadius: 2, background: i < idx ? (status === "failed" && i === idx - 1 ? "var(--neg)" : "var(--iris-300)") : "var(--bg-elev-3)", position: "relative", overflow: "hidden" }}>
          {i === idx - 1 && status === "computing" && (
            <div style={{ position: "absolute", inset: 0, background: "linear-gradient(90deg,transparent,rgba(255,255,255,0.4),transparent)", animation: "shimmer 1.4s linear infinite" }} />
          )}
        </div>
      ))}
    </div>
  );
}

/* ── Timeline steps (vertical) ── */
function Timeline({ status, failReason }: { status: string; failReason?: string }) {
  const steps = [
    { k: "submit",  l: "Intent submitted",    sub: "Posted to sealed-intent program" },
    { k: "seal",    l: "Min fill encrypted",  sub: "Arcium MPC envelope" },
    { k: "bid",     l: "Solvers bidding",     sub: "Blind auction window" },
    { k: "mpc",     l: "MPC decryption",      sub: "Comparing bids confidentially" },
    { k: "settle",  l: "Settled on-chain",    sub: "Atomic swap executed" },
  ];
  const idx = status === "open" ? 2 : status === "computing" ? 3 : (status === "executed" || status === "settled") ? 5 : status === "failed" ? 3 : 0;
  return (
    <div style={{ position: "relative" }}>
      {steps.map((s, i) => {
        const done   = i < idx - 1;
        const active = i === idx - 1;
        const failed = status === "failed" && active;
        return (
          <div key={s.k} style={{ display: "flex", gap: 12, paddingBottom: i < 4 ? 14 : 0, position: "relative" }}>
            {i < 4 && <div style={{ position: "absolute", left: 7, top: 18, bottom: 0, width: 1, background: done ? "var(--iris-200)" : "var(--hair-strong)" }} />}
            <div style={{ width: 14, height: 14, borderRadius: "50%", background: failed ? "var(--neg)" : done || active ? "var(--iris-300)" : "var(--bg-elev-3)", border: `1px solid ${failed ? "var(--neg)" : done || active ? "var(--iris-300)" : "var(--hair-strong)"}`, flexShrink: 0, marginTop: 2, position: "relative" }}>
              {active && !failed && <div style={{ position: "absolute", inset: -2, borderRadius: "50%", background: "var(--iris-300)", opacity: 0.3, animation: "pulseDot 2s ease-out infinite" }} />}
            </div>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 13, fontWeight: 500, color: done || active ? "var(--text)" : "var(--text-dim)" }}>{s.l}</div>
              <div style={{ fontSize: 11.5, color: "var(--text-mute)", marginTop: 2 }}>{failed && failReason ? failReason : s.sub}</div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ── Empty state ── */
function EmptyState({ filter }: { filter: string }) {
  return (
    <div style={{ padding: "56px 24px", display: "flex", flexDirection: "column", alignItems: "center", gap: 14 }}>
      <div style={{ width: 56, height: 56, borderRadius: "50%", background: "var(--bg-elev-2)", border: "1px solid var(--hair-strong)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-dim)" }}>
        <IFilter s={20} />
      </div>
      <div style={{ textAlign: "center" }}>
        <div style={{ fontSize: 14, fontWeight: 550, marginBottom: 4 }}>No intents {filter !== "all" && `with status "${filter}"`}</div>
        <div style={{ fontSize: 12.5, color: "var(--text-mute)" }}>Submit a sealed intent on the Swap page to see it here.</div>
      </div>
    </div>
  );
}

/* ── Loading skeleton ── */
function LoadingSkeleton() {
  return (
    <div style={{ padding: "8px 0" }}>
      {[1, 2, 3].map((i) => (
        <div key={i} style={{ display: "flex", gap: 12, padding: "14px 16px", borderBottom: "1px solid var(--hair)", opacity: 1 - i * 0.2 }}>
          {[80, 120, 60, 60, 50].map((w, j) => (
            <div key={j} style={{ width: w, height: 14, borderRadius: 4, background: "var(--bg-elev-3)", flexShrink: 0 }} />
          ))}
        </div>
      ))}
    </div>
  );
}

/* ── Detail Drawer ── */
function DetailDrawer({ it, onClose }: { it: OnChainIntent; onClose: () => void }) {
  const status   = mapStatus(it.status);
  const tokenIn  = tokenByMint(it.tokenInMint);
  const tokenOut = tokenByMint(it.tokenOutMint);
  const sellStr  = tokenIn  ? `${fromBaseUnits(it.amountIn, tokenIn.decimals)} ${tokenIn.symbol}` : "?";
  const buyStr   = tokenOut ? tokenOut.symbol : "?";
  const fillStr  = it.fillAmount > 0n && tokenOut ? `${fromBaseUnits(it.fillAmount, tokenOut.decimals)} ${tokenOut.symbol}` : "—";

  return (
    <div
      onClick={onClose}
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.45)", zIndex: 200, display: "flex", justifyContent: "flex-end", backdropFilter: "blur(2px)", animation: "fadeIn 200ms" }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="fade-up"
        style={{ width: "min(440px, 100vw)", height: "100%", background: "var(--bg-elev-1)", borderLeft: "1px solid var(--hair-stronger)", overflowY: "auto", animation: "fadeUp 280ms cubic-bezier(0.22,0.61,0.36,1)" }}
      >
        <div style={{ padding: "18px 20px", borderBottom: "1px solid var(--hair-strong)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div className="mono" style={{ fontSize: 12, color: "var(--text-dim)", marginBottom: 2 }}>{abbrev(it.pda)}</div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 18, fontWeight: 550 }}>{sellStr} → {buyStr}</span>
            </div>
          </div>
          <button onClick={onClose} className="btn btn-ghost" style={{ width: 32, height: 32, padding: 0 }}><IX s={11} /></button>
        </div>
        <div style={{ padding: 20 }}>
          <StatusBadge status={status} />
          <div style={{ marginTop: 20, marginBottom: 20 }}>
            <div className="eyebrow" style={{ marginBottom: 12 }}>Timeline</div>
            <Timeline status={status} />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1, padding: 1, background: "var(--hair)", borderRadius: "var(--r-3)", overflow: "hidden", marginBottom: 20 }}>
            {[
              { l: "Sell",      v: sellStr },
              { l: "Buy",       v: buyStr  },
              { l: "Min fill",  v: status === "open" || status === "computing" ? "encrypted" : "revealed", iris: status === "open" || status === "computing" },
              { l: "Actual fill", v: fillStr, pos: fillStr !== "—" },
              { l: "Bidders",   v: String(it.bidCount) },
              { l: "Status",    v: status },
              { l: "End time",  v: fmtTime(it.endTime, status) },
              { l: "PDA",       v: abbrev(it.pda) },
            ].map((x, i) => (
              <div key={i} style={{ padding: "10px 12px", background: "var(--bg-elev-1)" }}>
                <div style={{ fontSize: 10.5, color: "var(--text-dim)", marginBottom: 3 }}>{x.l}</div>
                <div className="mono tabular" style={{ fontSize: 12.5, color: x.iris ? "var(--iris-300)" : x.pos ? "var(--pos)" : "var(--text)" }}>{x.v}</div>
              </div>
            ))}
          </div>
          <a href={`https://explorer.solana.com/address/${it.pda}?cluster=devnet`} target="_blank" rel="noreferrer" className="btn btn-secondary" style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: 6, marginBottom: 8 }}>
            <IExt s={11} />View on Solscan · <span className="mono">{abbrev(it.pda)}</span>
          </a>
          {(status === "open" || status === "computing") && (
            <button className="btn btn-secondary" style={{ width: "100%", color: "var(--neg)", borderColor: "rgba(244,113,116,0.25)", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
              <IX s={11} />Cancel intent
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ── Row ── */
function IntentRow({ it, onClick, isMobile }: { it: OnChainIntent; onClick: () => void; isMobile: boolean }) {
  const status   = mapStatus(it.status);
  const tokenIn  = tokenByMint(it.tokenInMint);
  const tokenOut = tokenByMint(it.tokenOutMint);
  const sellStr  = tokenIn  ? `${fromBaseUnits(it.amountIn, tokenIn.decimals).slice(0, 8)} ${tokenIn.symbol}` : "?";
  const buyStr   = tokenOut ? tokenOut.symbol : "?";
  const fillStr  = it.fillAmount > 0n && tokenOut ? `${fromBaseUnits(it.fillAmount, tokenOut.decimals).slice(0, 8)} ${tokenOut.symbol}` : null;
  const isActive = status === "open" || status === "computing";

  /* Desktop: 7-column | Mobile: 5-column (no MinFill, no Progress) */
  const cols = isMobile
    ? "minmax(80px,1fr) minmax(100px,1.4fr) 72px 72px 60px"
    : "130px 1.2fr 0.7fr 1fr 110px 100px 90px";

  return (
    <button
      onClick={onClick}
      style={{ display: "grid", gridTemplateColumns: cols, width: "100%", padding: isMobile ? "12px 12px" : "14px 16px", background: "transparent", border: "none", borderBottom: "1px solid var(--hair)", cursor: "pointer", transition: "background 120ms", alignItems: "center", textAlign: "left", gap: isMobile ? 8 : 16 }}
      onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => { e.currentTarget.style.background = "var(--bg-elev-2)"; }}
      onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => { e.currentTarget.style.background = "transparent"; }}
    >
      {/* Intent ID */}
      <div>
        <div className="mono" style={{ fontSize: 11, color: "var(--text)", display: "flex", alignItems: "center", gap: 4 }}>
          {abbrev(it.pda)}
        </div>
        {it.bidCount > 0 && !isMobile && <div style={{ fontSize: 10, color: "var(--text-dim)", marginTop: 2 }}>{it.bidCount} bid{it.bidCount !== 1 ? "s" : ""}</div>}
      </div>

      {/* Sell → Buy */}
      <div>
        <div style={{ display: "flex", alignItems: "center", gap: isMobile ? 4 : 6, fontSize: isMobile ? 12 : 13, flexWrap: "nowrap" }}>
          <span className="mono tabular" style={{ color: "var(--text)", fontSize: isMobile ? 11.5 : 13 }}>{sellStr}</span>
          <IArrow s={9} r={-90} />
          <span style={{ color: "var(--text)", fontSize: isMobile ? 11.5 : 13 }}>{buyStr}</span>
        </div>
      </div>

      {/* Min fill — desktop only */}
      {!isMobile && (
        <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, color: isActive ? "var(--iris-300)" : "var(--text-mute)" }}>
          {isActive && <ILock s={10} />}
          <span className="mono tabular">{isActive ? "encrypted" : "revealed"}</span>
        </div>
      )}

      {/* Progress — desktop only */}
      {!isMobile && <ProgressTimeline status={status} />}

      {/* Status */}
      <StatusBadge status={status} />

      {/* Age */}
      <span className="mono tabular" style={{ fontSize: isMobile ? 10.5 : 12, color: "var(--text-mute)" }}>{fmtTime(it.endTime, status)}</span>

      {/* Fill */}
      <div style={{ textAlign: "right" }}>
        {fillStr
          ? <>
              <div className="mono tabular" style={{ fontSize: isMobile ? 11 : 12, color: "var(--pos)" }}>{fillStr.split(" ")[0]}</div>
              <div style={{ fontSize: 10, color: "var(--text-dim)" }}>{fillStr.split(" ")[1]}</div>
            </>
          : <span style={{ color: "var(--text-faint)" }}>—</span>}
      </div>
    </button>
  );
}

const FILTERS = ["all", "open", "computing", "settled", "executed", "failed"] as const;
type Filter = typeof FILTERS[number];

/* ── Main ── */
export default function MyIntentsPage() {
  const { connection } = useConnection();
  const anchorWallet   = useAnchorWallet();
  const { umbraAddress } = useUmbra();

  const [intents,    setIntents]    = useState<OnChainIntent[]>([]);
  const [loading,    setLoading]    = useState(false);
  const [error,      setError]      = useState<string | null>(null);
  const [filter,     setFilter]     = useState<Filter>("all");
  const [search,     setSearch]     = useState("");
  const [showPrivate, setShowPrivate] = useState(true);
  const [selected,   setSelected]   = useState<OnChainIntent | null>(null);
  const [lastFetch,  setLastFetch]  = useState(0);
  const isMobile = useIsMobile();

  const load = useCallback(async () => {
    if (!anchorWallet) return;
    setLoading(true); setError(null);
    try {
      const data = await fetchUserIntents(connection, anchorWallet);
      data.sort((a, b) => b.endTime - a.endTime);
      setIntents(data);
      setLastFetch(Date.now());
    } catch (e: unknown) {
      const err = e as { message?: string };
      setError(err?.message ?? "Failed to load intents");
    } finally {
      setLoading(false);
    }
  }, [connection, anchorWallet]);

  useEffect(() => {
    load();
    const id = setInterval(load, 15_000);
    return () => clearInterval(id);
  }, [load]);

  const filtered = intents.filter((i) => {
    const st = mapStatus(i.status);
    if (filter !== "all" && st !== filter) return false;
    if (!showPrivate && umbraAddress && i.recipient === umbraAddress) return false;
    if (search && !i.pda.toLowerCase().includes(search.toLowerCase()) && !i.tokenInMint.toLowerCase().includes(search.toLowerCase()) && !i.tokenOutMint.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  const counts: Record<string, number> = { all: intents.length };
  FILTERS.forEach((f) => { if (f !== "all") counts[f] = intents.filter((i) => mapStatus(i.status) === f).length; });

  const syncedAt = lastFetch > 0 ? new Date(lastFetch).toLocaleTimeString() : "";

  if (!anchorWallet) {
    return (
      <div className="bg-dot" style={{ minHeight: "calc(100vh - 56px)", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div style={{ textAlign: "center" }}>
          <div style={{ width: 56, height: 56, borderRadius: "50%", background: "var(--bg-elev-2)", border: "1px solid var(--hair-strong)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-dim)", margin: "0 auto 16px" }}>
            <ILock s={20} />
          </div>
          <div style={{ fontSize: 15, fontWeight: 550, color: "var(--text-mute)", marginBottom: 6 }}>Connect your wallet</div>
          <div style={{ fontSize: 13, color: "var(--text-dim)" }}>Your intents will appear here after connecting.</div>
        </div>
      </div>
    );
  }

  return (
    <div className="container fade-up" style={{ paddingTop: 24 }}>

      {/* Header */}
      <div className="intents-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 20 }}>
        <div>
          <div className="eyebrow" style={{ marginBottom: 6 }}>History · auto-refresh 15s</div>
          <h1 style={{ fontSize: isMobile ? 22 : 28, fontWeight: 550, letterSpacing: "-0.025em" }}>My intents</h1>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {!isMobile && (
            <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 10px", background: "var(--bg-elev-1)", border: "1px solid var(--hair-strong)", borderRadius: "var(--r-3)", fontSize: 11, color: "var(--text-mute)" }}>
              <PulseDot color="var(--pos)" size={5} />
              <span>Synced</span>
              {syncedAt && <span className="mono tabular" style={{ color: "var(--text-dim)" }}>{syncedAt}</span>}
            </div>
          )}
          {loading && (
            <span style={{ fontSize: 11, color: "var(--text-dim)", display: "flex", alignItems: "center", gap: 5 }}>
              <span className="spin" style={{ display: "inline-block", width: 10, height: 10, border: "2px solid var(--bg-elev-3)", borderTopColor: "var(--iris-300)", borderRadius: "50%" }} />
              {!isMobile && "Syncing…"}
            </span>
          )}
          <button onClick={load} disabled={loading} className="btn btn-secondary" style={{ height: isMobile ? 32 : 36, display: "flex", alignItems: "center", gap: 6, fontSize: isMobile ? 12 : 13 }}>
            <IRefresh s={12} />{!isMobile && "Refresh"}
          </button>
        </div>
      </div>

      {error && (
        <div style={{ marginBottom: 16, padding: "10px 14px", background: "var(--neg-dim)", border: "1px solid rgba(244,113,116,0.22)", borderRadius: 10, fontSize: 12.5, color: "var(--neg)" }}>
          ⚠ {error}
        </div>
      )}

      {/* Toolbar */}
      <div className="intents-toolbar" style={{ display: "flex", gap: 8, marginBottom: 12, alignItems: "center", flexWrap: isMobile ? "wrap" : "nowrap" }}>
        {/* Filter pills */}
        <div className="intents-filter" style={{ display: "flex", gap: 2, padding: 3, background: "var(--bg-elev-1)", border: "1px solid var(--hair-strong)", borderRadius: "var(--r-4)", flexWrap: isMobile ? "wrap" : "nowrap" }}>
          {FILTERS.map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              style={{ padding: isMobile ? "5px 8px" : "7px 12px", background: filter === f ? "var(--bg-elev-3)" : "transparent", border: `1px solid ${filter === f ? "var(--hair-stronger)" : "transparent"}`, borderRadius: 6, color: filter === f ? "var(--text)" : "var(--text-mute)", fontSize: isMobile ? 11 : 12, cursor: "pointer", fontWeight: filter === f ? 550 : 450, transition: "all 150ms", display: "flex", alignItems: "center", gap: isMobile ? 4 : 6 }}
            >
              {isMobile ? f.charAt(0).toUpperCase() + f.slice(1, 3) : f.charAt(0).toUpperCase() + f.slice(1)}
              <span style={{ padding: "1px 5px", background: "var(--bg-elev-2)", border: "1px solid var(--hair)", borderRadius: 999, fontSize: 10, color: "var(--text-dim)" }} className="mono tabular">{counts[f] ?? 0}</span>
            </button>
          ))}
        </div>

        {/* Search */}
        <div style={{ flex: 1, minWidth: isMobile ? "100%" : 0, position: "relative" }}>
          <div style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--text-dim)" }}><ISearch s={13} /></div>
          <input value={search} onChange={(e) => setSearch(e.target.value)} className="input" placeholder={isMobile ? "Search…" : "Search by id, pair, or token…"} style={{ paddingLeft: 30 }} />
        </div>

        {/* Private toggle */}
        <button
          onClick={() => setShowPrivate((s) => !s)}
          style={{ display: "flex", alignItems: "center", gap: 6, padding: isMobile ? "6px 10px" : "7px 12px", background: showPrivate ? "var(--iris-25)" : "var(--bg-elev-1)", border: `1px solid ${showPrivate ? "var(--iris-100)" : "var(--hair-strong)"}`, borderRadius: "var(--r-3)", color: showPrivate ? "var(--iris-300)" : "var(--text-mute)", fontSize: 12, cursor: "pointer", whiteSpace: "nowrap" }}
        >
          {showPrivate ? <IEye s={12} /> : <IEyeOff s={12} />}
          {isMobile ? "Private" : "Include private swaps"}
        </button>
      </div>

      {/* Table */}
      <div style={{ background: "var(--bg-elev-1)", border: "1px solid var(--hair-strong)", borderRadius: "var(--r-5)", overflow: "hidden" }}>
        {/* Header */}
        <div style={{
          display: "grid",
          gridTemplateColumns: isMobile
            ? "minmax(80px,1fr) minmax(100px,1.4fr) 72px 72px 60px"
            : "130px 1.2fr 0.7fr 1fr 110px 100px 90px",
          gap: isMobile ? 8 : 16,
          padding: isMobile ? "8px 12px" : "10px 16px",
          background: "var(--bg-elev-2)",
          borderBottom: "1px solid var(--hair-strong)",
          fontSize: 10, color: "var(--text-dim)", letterSpacing: "0.08em", textTransform: "uppercase"
        }}>
          <span>Intent</span>
          <span>Sell → Buy</span>
          {!isMobile && <span>Min fill</span>}
          {!isMobile && <span>Progress</span>}
          <span>Status</span>
          <span>Age</span>
          <span style={{ textAlign: "right" }}>Fill</span>
        </div>

        {loading && intents.length === 0
          ? <LoadingSkeleton />
          : filtered.length === 0
          ? <EmptyState filter={filter} />
          : filtered.map((it) => <IntentRow key={it.pda} it={it} isMobile={isMobile} onClick={() => setSelected(it)} />)}
      </div>

      {selected && <DetailDrawer it={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}
