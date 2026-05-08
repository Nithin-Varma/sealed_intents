"use client";

import { useUmbra } from "@/lib/useUmbra";
import { useTokenBalances, fmtBal } from "@/lib/useTokenBalances";
import { toBaseUnits, UMBRA_SHIELDABLE_TOKENS } from "@/lib/tokens";
import { useState } from "react";

function StatusDot({ status }: { status: string }) {
  const cfg: Record<string, { c: string; l: string }> = {
    idle:         { c: "#475569", l: "Not connected" },
    initializing: { c: "#a855f7", l: "Connecting…" },
    unregistered: { c: "#f59e0b", l: "Needs setup" },
    registering:  { c: "#a855f7", l: "Registering…" },
    ready:        { c: "#10b981", l: "Active" },
    error:        { c: "#f87171", l: "Error" },
  };
  const m = cfg[status] ?? cfg.idle;
  const spinning = ["initializing", "registering"].includes(status);
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: m.c, fontWeight: 600 }}>
      {spinning
        ? <span className="spin" style={{ display: "inline-block", width: 8, height: 8, border: `2px solid ${m.c}44`, borderTopColor: m.c, borderRadius: "50%" }} />
        : <span style={{ width: 7, height: 7, borderRadius: "50%", background: m.c, display: "inline-block" }} />
      }
      {m.l}
    </span>
  );
}

function Row({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", padding: "10px 0", borderBottom: "1px solid rgba(255,255,255,.04)" }}>
      <span style={{ fontSize: 12.5, color: "#64748b" }}>{label}</span>
      <div style={{ textAlign: "right" }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: "#e2e8f0", fontFamily: "JetBrains Mono, monospace" }}>{value}</div>
        {sub && <div style={{ fontSize: 10, color: "#475569", marginTop: 2 }}>{sub}</div>}
      </div>
    </div>
  );
}

export default function PrivacyPage() {
  const {
    status, error, umbraAddress,
    shieldedBalances, init, register,
    shield, unshield, refreshBalances,
    isShielding,
  } = useUmbra();

  const publicBalances = useTokenBalances();
  const [shieldInputs, setShieldInputs] = useState<Record<string, string>>({});
  const [activeTab, setActiveTab] = useState<"shield" | "unshield">("shield");

  const isReady    = status === "ready";
  const isBusy     = ["initializing", "registering"].includes(status);
  const needsSetup = status === "unregistered";

  return (
    <div className="dot-grid" style={{ minHeight: "calc(100vh - 58px)", padding: "44px 28px 70px" }}>
      <div style={{ maxWidth: 560, margin: "0 auto" }}>

        <div style={{ marginBottom: 28 }}>
          <h2 style={{ fontSize: 24, fontWeight: 800, letterSpacing: "-.04em", color: "#f1f5f9", marginBottom: 4 }}>
            🔒 Private Account
          </h2>
          <p style={{ color: "#64748b", fontSize: 13.5 }}>
            Shield token balances via Arcium MPC · powered by Umbra Privacy
          </p>
        </div>

        {/* Status card */}
        <div className="glass-d" style={{ borderRadius: 16, padding: "18px 20px", marginBottom: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: "#475569", letterSpacing: ".07em", textTransform: "uppercase" }}>
              Umbra Status
            </span>
            <StatusDot status={status} />
          </div>

          {umbraAddress && (
            <Row
              label="Private address"
              value={`${umbraAddress.slice(0, 6)}…${umbraAddress}`}
              sub="derived from your wallet · deterministic"
            />
          )}

          {error && (
            <div style={{ margin: "10px 0", padding: "10px 14px", background: "rgba(239,68,68,.08)", border: "1px solid rgba(239,68,68,.2)", borderRadius: 10, fontSize: 12.5, color: "#fca5a5" }}>
              ⚠ {error}
            </div>
          )}

          <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
            {status === "idle" && (
              <button onClick={init} style={btn("#a78bfa", "rgba(124,58,237,.15)")}>
                Connect Umbra
              </button>
            )}
            {needsSetup && (
              <button onClick={register} disabled={isBusy} style={btn("#10b981", "rgba(16,185,129,.12)")}>
                Set up private account
              </button>
            )}
            {isReady && (
              <button onClick={refreshBalances} style={btn("#64748b", "rgba(100,116,139,.1)")}>
                ↻ Refresh
              </button>
            )}
            {isBusy && (
              <span style={{ fontSize: 12, color: "#a78bfa", display: "flex", alignItems: "center", gap: 6 }}>
                <span className="spin" style={{ display: "inline-block", width: 10, height: 10, border: "2px solid #33415520", borderTopColor: "#a78bfa", borderRadius: "50%" }} />
                {status === "registering" ? "Registering with Umbra…" : "Connecting…"}
              </span>
            )}
          </div>
        </div>

        {/* Shielded balances */}
        {isReady && (
          <div className="glass-d" style={{ borderRadius: 16, padding: "18px 20px", marginBottom: 16 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: "#475569", letterSpacing: ".07em", textTransform: "uppercase", marginBottom: 14 }}>
              Shielded Balances (ETA)
            </div>
            {shieldedBalances.every(b => b.amount === "0") ? (
              <div style={{ fontSize: 13, color: "#334155", textAlign: "center", padding: "12px 0" }}>
                No shielded tokens yet
              </div>
            ) : (
              shieldedBalances.filter(b => b.amount !== "0").map((b) => (
                <Row
                  key={b.mint}
                  label={b.symbol}
                  value={`${b.amount} ${b.symbol}`}
                  sub="encrypted · hidden on-chain"
                />
              ))
            )}
          </div>
        )}

        {/* Shield / Unshield */}
        {isReady && (
          <div className="glass-d" style={{ borderRadius: 16, padding: "18px 20px" }}>
            <div style={{ display: "flex", gap: 6, marginBottom: 16 }}>
              {(["shield", "unshield"] as const).map((t) => (
                <button key={t} onClick={() => setActiveTab(t)} style={{
                  padding: "5px 14px", borderRadius: 8, fontSize: 12, fontWeight: 600,
                  cursor: "pointer", fontFamily: "Inter, sans-serif",
                  border: activeTab === t ? "1px solid rgba(124,58,237,.5)" : "1px solid rgba(255,255,255,.06)",
                  background: activeTab === t ? "rgba(124,58,237,.14)" : "transparent",
                  color: activeTab === t ? "#c4b5fd" : "#475569",
                  textTransform: "capitalize",
                }}>
                  {t === "shield" ? "🔒 Shield" : "🔓 Unshield"}
                </button>
              ))}
            </div>

            <div style={{ fontSize: 12, color: "#475569", marginBottom: 14, lineHeight: 1.5 }}>
              {activeTab === "shield"
                ? "Move tokens from your public wallet into your encrypted private account."
                : "Move tokens from your encrypted account back to your public wallet."}
            </div>

            {UMBRA_SHIELDABLE_TOKENS.map((token) => {
              const sb      = shieldedBalances.find(b => b.mint === token.mint.toBase58());
              const pubBal  = publicBalances[token.symbol] ?? "0";
              const maxAmt  = activeTab === "shield" ? pubBal : (sb?.amount ?? "0");
              const input   = shieldInputs[token.mint.toBase58()] ?? "";

              return (
                <div key={token.mint.toBase58()} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                  <div style={{ width: 72, fontSize: 12.5, color: "#94a3b8", fontWeight: 600 }}>{token.symbol}</div>
                  <div style={{ flex: 1, fontSize: 11, color: "#475569" }}>
                    {activeTab === "shield" ? `Public: ${fmtBal(pubBal)}` : `Shielded: ${fmtBal(sb?.amount ?? "0")}`}
                  </div>
                  <input
                    type="number"
                    placeholder="Amount"
                    value={input}
                    onChange={(e) => setShieldInputs(p => ({ ...p, [token.mint.toBase58()]: e.target.value }))}
                    style={{
                      width: 100, padding: "6px 10px", borderRadius: 8,
                      border: "1px solid rgba(255,255,255,.08)", background: "rgba(10,14,26,.7)",
                      color: "#f1f5f9", fontSize: 12, fontFamily: "JetBrains Mono, monospace", outline: "none",
                    }}
                  />
                  <button
                    onClick={() => setShieldInputs(p => ({ ...p, [token.mint.toBase58()]: maxAmt }))}
                    style={{ fontSize: 10, color: "#a78bfa", background: "none", border: "none", cursor: "pointer", padding: "0 4px" }}
                  >
                    MAX
                  </button>
                  <button
                    disabled={!input || parseFloat(input) <= 0 || isShielding}
                    onClick={async () => {
                      if (!input) return;
                      const amt = toBaseUnits(input, token.decimals);
                      if (activeTab === "shield") await shield(token.mint.toBase58(), token.decimals, amt);
                      else await unshield(token.mint.toBase58(), amt);
                      setShieldInputs(p => ({ ...p, [token.mint.toBase58()]: "" }));
                    }}
                    style={{
                      ...btn("#a78bfa", "rgba(124,58,237,.15)"),
                      padding: "5px 12px", fontSize: 11,
                      opacity: !input || parseFloat(input) <= 0 || isShielding ? 0.4 : 1,
                    }}
                  >
                    {isShielding ? "…" : activeTab === "shield" ? "Shield" : "Unshield"}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* How it works */}
        <div style={{ marginTop: 20, padding: "14px 18px", background: "rgba(124,58,237,.05)", border: "1px solid rgba(124,58,237,.1)", borderRadius: 12 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: "#6d28d9", letterSpacing: ".07em", textTransform: "uppercase", marginBottom: 8 }}>
            How it works
          </div>
          <ul style={{ margin: 0, paddingLeft: 16, fontSize: 12, color: "#64748b", lineHeight: 1.9 }}>
            <li>Your wallet signs once to derive a deterministic Umbra keypair</li>
            <li>One-time setup creates your Encrypted Token Accounts (ETAs)</li>
            <li>Shield moves tokens from your public wallet into the encrypted ETA</li>
            <li>Your shielded balance is hidden — only you can see it</li>
            <li>
              Get test tokens (SOL, dUSDC, dUSDT) at{" "}
              <a href="https://faucet.umbraprivacy.com/" target="_blank" rel="noopener noreferrer"
                style={{ color: "#a78bfa", textDecoration: "underline" }}>
                faucet.umbraprivacy.com
              </a>
            </li>
          </ul>
        </div>

      </div>
    </div>
  );
}

function btn(color: string, bg: string): React.CSSProperties {
  return {
    padding: "7px 16px", borderRadius: 9, fontSize: 12, fontWeight: 600,
    cursor: "pointer", fontFamily: "Inter, sans-serif",
    border: `1px solid ${color}44`, background: bg, color,
    transition: "all .15s",
  };
}
