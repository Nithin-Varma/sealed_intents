"use client";

import React, { useState, useEffect } from "react";
import { ILock, IShield } from "@/components/Icons";

type Status = "open" | "closed" | "computing" | "winner";

interface Bid {
  addr: string;
  ts: number;
}

const ADDRS = ["5pTy...8fGh", "Qr7j...9wLs", "6aKm...1eTu"];

const STEPS: { id: Status; l: string }[] = [
  { id: "open",      l: "Open" },
  { id: "closed",    l: "Bidding Closed" },
  { id: "computing", l: "MPC Computing" },
  { id: "winner",    l: "Winner!" },
];

export default function AuctionPage() {
  const [tl, setTl]           = useState(30);
  const [bids, setBids]       = useState<Bid[]>([{ addr: "7xKp...3mNq", ts: 28 }, { addr: "9vRt...8bLw", ts: 22 }, { addr: "3hFm...2cXp", ts: 15 }]);
  const [status, setStatus]   = useState<Status>("open");
  const [particles, setParticles] = useState<{ id: number; x: number; y: number; c: string; sz: number; dl: number }[]>([]);
  const [newBid, setNewBid]   = useState(false);

  useEffect(() => {
    if (status !== "open") return;
    const t = setInterval(() => {
      setTl((p) => {
        if (p <= 1) { setStatus("closed"); return 0; }
        if (p % 8 === 0) {
          setBids((b) => [{ addr: ADDRS[Math.floor(Math.random() * 3)], ts: p - 1 }, ...b]);
          setNewBid(true);
          setTimeout(() => setNewBid(false), 500);
        }
        return p - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [status]);

  useEffect(() => {
    if (status === "closed") setTimeout(() => setStatus("computing"), 1600);
    if (status === "computing") {
      setTimeout(() => {
        setStatus("winner");
        const ps = Array.from({ length: 28 }, (_, i) => ({
          id: i,
          x: Math.random() * 400 - 200,
          y: Math.random() * 200 + 40,
          c: ["#f59e0b", "#a855f7", "#06b6d4", "#10b981", "#e879f9"][i % 5],
          sz: Math.random() * 8 + 4,
          dl: Math.random() * 0.5,
        }));
        setParticles(ps);
        setTimeout(() => setParticles([]), 2200);
      }, 3800);
    }
  }, [status]);

  const cur     = STEPS.findIndex((s) => s.id === status);
  const R       = 52;
  const circ    = 2 * Math.PI * R;
  const col     = tl <= 5 ? "#ef4444" : tl <= 10 ? "#f59e0b" : "#06b6d4";

  return (
    <div className="dot-grid" style={{ minHeight: "calc(100vh - 58px)", padding: "44px 28px 70px" }}>
      <div style={{ maxWidth: 600, margin: "0 auto" }}>

        {/* Header */}
        <div style={{ marginBottom: 22 }}>
          <div style={{ fontSize: 11, color: "#475569", fontFamily: "JetBrains Mono, monospace", marginBottom: 5 }}>INTENT #INT-006</div>
          <h2 style={{ fontSize: 22, fontWeight: 800, color: "#f1f5f9", letterSpacing: "-.03em" }}>2.5 SOL → USDC</h2>
          <div style={{ color: "#64748b", fontSize: 13, marginTop: 2 }}>
            Min fill: <span style={{ color: "#f1f5f9", fontFamily: "JetBrains Mono, monospace", fontSize: 12 }}>🔒 encrypted</span>
          </div>
        </div>

        {/* Main card */}
        <div
          className={`glass-d card-glow${status === "winner" ? " gold-aura" : ""}`}
          style={{ borderRadius: 22, padding: "28px 24px", position: "relative", overflow: "hidden" }}
        >
          {/* MPC border animation */}
          {status === "computing" && (
            <div style={{ position: "absolute", inset: -2, pointerEvents: "none", zIndex: 0 }}>
              <svg style={{ position: "absolute", inset: -2, width: "calc(100% + 4px)", height: "calc(100% + 4px)" }} viewBox="0 0 100 100" preserveAspectRatio="none">
                <defs>
                  <linearGradient id="mpg2" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%"   stopColor="#7c3aed" />
                    <stop offset="100%" stopColor="#06b6d4" />
                  </linearGradient>
                </defs>
                <rect x="2" y="2" width="96" height="96" rx="18" fill="none" stroke="url(#mpg2)" strokeWidth="2" strokeDasharray="35 260" className="mpc-s" />
              </svg>
            </div>
          )}

          {/* Confetti particles */}
          {particles.map((p) => (
            <div
              key={p.id}
              className="cp"
              style={{
                position: "absolute",
                left: `calc(50% + ${p.x}px)`,
                top: "50%",
                width: p.sz,
                height: p.sz,
                borderRadius: p.id % 3 ? "50%" : "2px",
                background: p.c,
                animationDelay: `${p.dl}s`,
                pointerEvents: "none",
                zIndex: 10,
              }}
            />
          ))}

          <div style={{ position: "relative", zIndex: 1 }}>
            {/* Progress stepper */}
            <div style={{ display: "flex", alignItems: "center", marginBottom: 28 }}>
              {STEPS.map((s, i) => (
                <React.Fragment key={s.id}>
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 5 }}>
                    <div
                      style={{
                        width: 26, height: 26, borderRadius: "50%",
                        border: `2px solid ${i <= cur ? "rgba(124,58,237,.7)" : "rgba(26,34,53,.8)"}`,
                        background: i <= cur ? "rgba(124,58,237,.22)" : "transparent",
                        display: "flex", alignItems: "center", justifyContent: "center",
                        transition: "all .4s",
                      }}
                    >
                      {i === cur && status === "computing" ? (
                        <div className="spin" style={{ width: 12, height: 12, borderRadius: "50%", border: "2px solid transparent", borderTopColor: "#a855f7" }} />
                      ) : (
                        <div style={{ width: 8, height: 8, borderRadius: "50%", background: i <= cur ? "#a855f7" : "rgba(26,34,53,.9)", transition: "all .4s" }} />
                      )}
                    </div>
                    <span style={{ fontSize: 9.5, color: i === cur ? "#f1f5f9" : "#475569", fontWeight: i === cur ? 600 : 400, whiteSpace: "nowrap" }}>{s.l}</span>
                  </div>
                  {i < STEPS.length - 1 && (
                    <div style={{ flex: 1, height: 2, background: i < cur ? "linear-gradient(90deg,#7c3aed,#a855f7)" : "rgba(26,34,53,.8)", marginBottom: 16, borderRadius: 1, transition: "background .5s" }} />
                  )}
                </React.Fragment>
              ))}
            </div>

            {status === "winner" ? (
              <div className="fi" style={{ textAlign: "center", padding: "16px 0" }}>
                <div style={{ fontSize: 44, marginBottom: 8 }}>🏆</div>
                <div style={{ fontSize: 24, fontWeight: 800, letterSpacing: "-.03em", marginBottom: 4 }} className="gt-warm">Solver Won!</div>
                <div style={{ color: "#94a3b8", fontSize: 13, marginBottom: 6 }}>Best sealed bid received</div>
                <div style={{ fontSize: 30, fontWeight: 700, fontFamily: "JetBrains Mono, monospace", color: "#f1f5f9", marginBottom: 3 }}>402.8 USDC</div>
                <div style={{ color: "#10b981", fontSize: 12, marginBottom: 22 }}>+2.8 USDC above your minimum</div>
                <button className="btn-p" style={{ padding: "13px 40px", borderRadius: 12, fontSize: 14 }}>Execute Swap →</button>
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 20 }}>
                {/* Countdown ring */}
                <svg width="140" height="140" viewBox="0 0 120 120">
                  <circle cx="60" cy="60" r={R} fill="none" stroke="rgba(26,34,53,.8)" strokeWidth="6" />
                  <circle
                    cx="60" cy="60" r={R} fill="none"
                    stroke={col} strokeWidth="6" strokeLinecap="round"
                    strokeDasharray={circ}
                    strokeDashoffset={circ * (1 - tl / 30)}
                    transform="rotate(-90 60 60)"
                    style={{ transition: "stroke-dashoffset 1s linear, stroke .5s" }}
                  />
                  <text x="60" y="56" textAnchor="middle" fill={col} fontSize="22" fontWeight="700" fontFamily="JetBrains Mono,monospace">{tl}</text>
                  <text x="60" y="70" textAnchor="middle" fill="#475569" fontSize="10" fontFamily="Inter,sans-serif">seconds</text>
                </svg>

                <div style={{ textAlign: "center", width: "100%" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 7, marginBottom: 14 }}>
                    <div
                      style={{ width: 7, height: 7, borderRadius: "50%", background: status === "computing" ? "#a855f7" : "#10b981" }}
                      className={status === "open" ? "pdot" : ""}
                    />
                    <span style={{ fontSize: 13.5, fontWeight: 600, color: status === "computing" ? "#a855f7" : "#f1f5f9" }}>
                      {status === "open"
                        ? `${bids.length} solver${bids.length !== 1 ? "s" : ""} bid`
                        : status === "closed"
                        ? "Bidding closed"
                        : "Computing winner via MPC..."}
                    </span>
                  </div>

                  {/* Bid list */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 5, maxHeight: 190, overflowY: "auto" }}>
                    {bids.map((b, i) => (
                      <div
                        key={i}
                        className={i === 0 && newBid ? "bslide" : ""}
                        style={{ display: "flex", alignItems: "center", gap: 9, padding: "9px 13px", background: "rgba(6,9,18,.5)", border: "1px solid rgba(255,255,255,.05)", borderRadius: 10 }}
                      >
                        <div style={{ width: 24, height: 24, borderRadius: "50%", background: `hsl(${b.addr.charCodeAt(0) * 17 % 360},35%,16%)`, border: "1px solid rgba(255,255,255,.06)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 9, color: "#64748b", fontFamily: "JetBrains Mono, monospace", flexShrink: 0 }}>
                          {b.addr.slice(0, 2)}
                        </div>
                        <span style={{ fontFamily: "JetBrains Mono, monospace", fontSize: 11.5, color: "#64748b", flex: 1 }}>{b.addr}</span>
                        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                          <ILock s={10} />
                          <span style={{ fontSize: 12, fontWeight: 600, color: "#334155", fontFamily: "JetBrains Mono, monospace" }}>??? USDC</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Arcium badge */}
        <div style={{ marginTop: 18, padding: "13px 15px", background: "rgba(6,182,212,.05)", border: "1px solid rgba(6,182,212,.13)", borderRadius: 12, display: "flex", alignItems: "center", gap: 10 }}>
          <IShield s={15} c="#38bdf8" />
          <div>
            <div style={{ fontSize: 11.5, fontWeight: 600, color: "#38bdf8" }}>Arcium MPC Active</div>
            <div style={{ fontSize: 11, color: "#475569" }}>All bids remain encrypted until winner is computed.</div>
          </div>
        </div>
      </div>
    </div>
  );
}
