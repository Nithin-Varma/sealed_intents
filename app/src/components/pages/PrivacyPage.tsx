"use client";

import { useUmbra } from "@/lib/useUmbra";
import { useTokenBalances, fmtBal } from "@/lib/useTokenBalances";
import { toBaseUnits, UMBRA_SHIELDABLE_TOKENS } from "@/lib/tokens";
import { useState, useCallback, useEffect, useMemo } from "react";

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
    shieldedBalances, derivedBalances, init, register,
    shield, shieldFromSwap, unshield, privateSwap, refreshBalances, refreshDerived,
    isShielding, isAutoShielding, shieldStep, privateSwapStep,
  } = useUmbra();

  const publicBalances = useTokenBalances();
  const [shieldInputs,  setShieldInputs]  = useState<Record<string, string>>({});
  const [activeTab,     setActiveTab]     = useState<"shield" | "unshield">("shield");
  const [copied,        setCopied]        = useState(false);
  const [destAddr,      setDestAddr]      = useState("");      // custom unshield destination

  // Private Swap state
  const [psFromMint,  setPsFromMint]  = useState<string>("");
  const [psToMint,    setPsToMint]    = useState<string>("");
  const [psAmount,    setPsAmount]    = useState<string>("");
  const [psMinFill,   setPsMinFill]   = useState<string>("");
  const [psWindow,    setPsWindow]    = useState<string>("30s");
  const [psResult,    setPsResult]    = useState<{ sig: string; pda: string } | null>(null);
  const [psError,     setPsError]     = useState<string | null>(null);
  const [psLoading,   setPsLoading]   = useState(false);

  // Tokens available for private swap = shielded tokens with non-zero balance (SOL excluded — needs SPL ATA)
  const psAvailableFrom = useMemo(
    () => shieldedBalances.filter(b => b.raw > 0n && b.symbol !== "SOL"),
    [shieldedBalances],
  );
  const psFromToken  = useMemo(() => UMBRA_SHIELDABLE_TOKENS.find(t => t.mint.toBase58() === psFromMint), [psFromMint]);
  const psToToken    = useMemo(() => UMBRA_SHIELDABLE_TOKENS.find(t => t.mint.toBase58() === psToMint),   [psToMint]);
  const psFromBal    = useMemo(() => shieldedBalances.find(b => b.mint === psFromMint), [shieldedBalances, psFromMint]);

  // Auto-select 'from' when available tokens change
  useEffect(() => {
    if (!psFromMint && psAvailableFrom.length > 0) {
      setPsFromMint(psAvailableFrom[0].mint);
    }
  }, [psAvailableFrom, psFromMint]);

  // Auto-select 'to' as different token from 'from' (never pick SOL — can't receive SOL via token program)
  useEffect(() => {
    if (!psToMint || psToMint === psFromMint) {
      const other = UMBRA_SHIELDABLE_TOKENS.find(
        t => t.mint.toBase58() !== psFromMint && t.symbol !== "SOL",
      );
      if (other) setPsToMint(other.mint.toBase58());
    }
  }, [psFromMint, psToMint]);

  const copyAddress = useCallback(() => {
    if (!umbraAddress) return;
    navigator.clipboard.writeText(umbraAddress).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  }, [umbraAddress]);

  const isReady    = status === "ready";
  const isBusy     = ["initializing", "registering"].includes(status);
  const needsSetup = status === "unregistered";

  // Refresh derived ATA balances on mount and every 15s
  useEffect(() => {
    if (!isReady) return;
    refreshDerived();
    const id = setInterval(refreshDerived, 15_000);
    return () => clearInterval(id);
  }, [isReady, refreshDerived]);

  // Combined refresh handler for the Refresh button
  const handleRefresh = useCallback(async () => {
    await Promise.all([refreshBalances(), refreshDerived()]);
  }, [refreshBalances, refreshDerived]);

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
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 0", borderBottom: "1px solid rgba(255,255,255,.04)" }}>
              <span style={{ fontSize: 12.5, color: "#64748b" }}>Private address</span>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: "#e2e8f0", fontFamily: "JetBrains Mono, monospace" }}>
                    {umbraAddress.slice(0, 6)}…{umbraAddress.slice(-6)}
                  </div>
                  <div style={{ fontSize: 10, color: "#475569", marginTop: 2 }}>derived from your wallet · deterministic</div>
                </div>
                <button
                  onClick={copyAddress}
                  title="Copy full address"
                  style={{
                    background: copied ? "rgba(16,185,129,.15)" : "rgba(255,255,255,.04)",
                    border: `1px solid ${copied ? "rgba(16,185,129,.35)" : "rgba(255,255,255,.08)"}`,
                    borderRadius: 7, color: copied ? "#34d399" : "#64748b",
                    cursor: "pointer", fontSize: 11, padding: "4px 8px",
                    fontFamily: "Inter, sans-serif", fontWeight: 600,
                    transition: "all .15s", flexShrink: 0,
                  }}
                >
                  {copied ? "Copied ✓" : "Copy"}
                </button>
              </div>
            </div>
          )}

          {error && (
            <div style={{ margin: "10px 0", padding: "12px 14px", background: "rgba(239,68,68,.12)", border: "1px solid rgba(239,68,68,.35)", borderRadius: 10, fontSize: 12.5, color: "#fca5a5", lineHeight: 1.5 }}>
              ⚠ <strong>Error:</strong> {error}
              <div style={{ fontSize: 10.5, color: "#f87171", marginTop: 4 }}>Check the browser console (F12 → Console) for more details.</div>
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
              <button onClick={handleRefresh} style={btn("#64748b", "rgba(100,116,139,.1)")}>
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

        {/* Auto-shield in progress banner */}
        {isAutoShielding && (
          <div style={{ marginBottom: 14, padding: "10px 14px", background: "rgba(167,139,250,.08)", border: "1px solid rgba(167,139,250,.25)", borderRadius: 12, fontSize: 12, color: "#c4b5fd", display: "flex", alignItems: "center", gap: 8 }}>
            <span className="spin" style={{ display: "inline-block", width: 10, height: 10, border: "2px solid rgba(167,139,250,.2)", borderTopColor: "#a78bfa", borderRadius: "50%", flexShrink: 0 }} />
            Auto-shielding swap receipts into ETA via Arcium MPC… (no action needed)
          </div>
        )}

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

        {/* Received from private swaps — tokens at derived ATA, not yet in ETA */}
        {isReady && derivedBalances.length > 0 && (
          <div className="glass-d" style={{ borderRadius: 16, padding: "18px 20px", marginBottom: 16, border: "1px solid rgba(245,158,11,.2)", background: "rgba(245,158,11,.03)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "#f59e0b", letterSpacing: ".07em", textTransform: "uppercase" }}>
                ⚠ Received from Private Swaps
              </div>
              <button onClick={refreshDerived} style={{ fontSize: 10, color: "#64748b", background: "none", border: "none", cursor: "pointer" }}>↻ Refresh</button>
            </div>
            <p style={{ fontSize: 11.5, color: "#92400e", background: "rgba(245,158,11,.08)", border: "1px solid rgba(245,158,11,.15)", borderRadius: 8, padding: "8px 12px", margin: "0 0 12px", lineHeight: 1.6 }}>
              These tokens landed at your derived address's <strong style={{ color: "#fbbf24" }}>public ATA</strong> — they are visible on-chain.
              Click <strong style={{ color: "#fbbf24" }}>Shield → ETA</strong> to move them into your encrypted account and hide the balance.
            </p>
            {derivedBalances.map((b) => {
              const token = UMBRA_SHIELDABLE_TOKENS.find(t => t.mint.toBase58() === b.mint);
              return (
                <div key={b.mint} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                  <div style={{ width: 72, fontSize: 12.5, color: "#fbbf24", fontWeight: 600 }}>{b.symbol}</div>
                  <div style={{ flex: 1, fontSize: 11, color: "#92400e", fontFamily: "JetBrains Mono, monospace" }}>
                    {b.amount} {b.symbol}
                  </div>
                  <button
                    disabled={isShielding}
                    onClick={async () => {
                      if (!token) return;
                      await shieldFromSwap(b.mint, token.decimals, b.raw);
                    }}
                    style={{
                      padding: "5px 14px", borderRadius: 8, fontSize: 11, fontWeight: 700,
                      cursor: isShielding ? "not-allowed" : "pointer", fontFamily: "Inter, sans-serif",
                      border: "1px solid rgba(245,158,11,.5)", background: "rgba(245,158,11,.12)",
                      color: "#fbbf24", opacity: isShielding ? 0.5 : 1, transition: "all .15s",
                    }}
                  >
                    {isShielding ? "…" : "Shield → ETA"}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Private Swap */}
        {isReady && psAvailableFrom.length > 0 && (
          <div className="glass-d" style={{ borderRadius: 16, padding: "18px 20px", marginBottom: 16, border: "1px solid rgba(139,92,246,.2)" }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: "#a78bfa", letterSpacing: ".07em", textTransform: "uppercase", marginBottom: 4 }}>
              🔄 Private Swap
            </div>
            <p style={{ fontSize: 11.5, color: "#64748b", marginTop: 0, marginBottom: 14, lineHeight: 1.6 }}>
              Swap tokens <strong style={{ color: "#c4b5fd" }}>entirely within your encrypted account</strong>.
              Your main wallet is never involved — no Phantom popup, no on-chain link to your identity.
            </p>

            {psResult && (
              <div style={{ marginBottom: 12, padding: "10px 14px", background: "rgba(16,185,129,.1)", border: "1px solid rgba(16,185,129,.3)", borderRadius: 10, fontSize: 12, color: "#34d399" }}>
                ✓ Intent created! The solver will fill your swap privately.
                <br />
                <span style={{ fontSize: 10, color: "#059669" }}>Sig: {psResult.sig.slice(0,16)}… · PDA: {psResult.pda.slice(0,10)}…</span>
                <br />
                <span style={{ fontSize: 10.5, color: "#6ee7b7" }}>When filled, output auto-shields to your ETA automatically.</span>
              </div>
            )}
            {psError && (
              <div style={{ marginBottom: 12, padding: "10px 14px", background: "rgba(239,68,68,.1)", border: "1px solid rgba(239,68,68,.3)", borderRadius: 10, fontSize: 12, color: "#fca5a5" }}>
                ⚠ {psError}
              </div>
            )}

            {/* From token */}
            <div style={{ display: "flex", gap: 8, marginBottom: 10, alignItems: "center" }}>
              <div style={{ fontSize: 11.5, color: "#64748b", width: 36 }}>From</div>
              <select
                value={psFromMint}
                onChange={e => setPsFromMint(e.target.value)}
                style={selectStyle}
              >
                {psAvailableFrom.map(b => (
                  <option key={b.mint} value={b.mint}>{b.symbol} ({b.amount})</option>
                ))}
              </select>
            </div>

            {/* To token */}
            <div style={{ display: "flex", gap: 8, marginBottom: 10, alignItems: "center" }}>
              <div style={{ fontSize: 11.5, color: "#64748b", width: 36 }}>To</div>
              <select
                value={psToMint}
                onChange={e => setPsToMint(e.target.value)}
                style={selectStyle}
              >
                {UMBRA_SHIELDABLE_TOKENS.filter(t => t.mint.toBase58() !== psFromMint && t.symbol !== "SOL").map(t => (
                  <option key={t.mint.toBase58()} value={t.mint.toBase58()}>{t.symbol}</option>
                ))}
              </select>
            </div>

            {/* Amount + max */}
            <div style={{ display: "flex", gap: 8, marginBottom: 10, alignItems: "center" }}>
              <div style={{ fontSize: 11.5, color: "#64748b", width: 36 }}>Amt</div>
              <input
                type="number"
                placeholder={`Amount (max ${psFromBal?.amount ?? "0"})`}
                value={psAmount}
                onChange={e => setPsAmount(e.target.value)}
                style={{ ...inputStyle, flex: 1 }}
              />
              <button
                onClick={() => setPsAmount(psFromBal?.amount ?? "0")}
                style={{ fontSize: 10, color: "#a78bfa", background: "none", border: "none", cursor: "pointer", padding: "0 4px", flexShrink: 0 }}
              >
                MAX
              </button>
            </div>

            {/* Min fill */}
            <div style={{ display: "flex", gap: 8, marginBottom: 10, alignItems: "center" }}>
              <div style={{ fontSize: 11.5, color: "#64748b", width: 36, flexShrink: 0 }}>Min</div>
              <input
                type="number"
                placeholder={`Min fill (in ${psToToken?.symbol ?? "output token"})`}
                value={psMinFill}
                onChange={e => setPsMinFill(e.target.value)}
                style={{ ...inputStyle, flex: 1 }}
              />
              <select
                value={psWindow}
                onChange={e => setPsWindow(e.target.value)}
                style={{ ...selectStyle, width: 70, flex: "none" }}
              >
                {["15s", "30s", "60s"].map(w => <option key={w} value={w}>{w}</option>)}
              </select>
            </div>

            {/* Step indicator */}
            {(psLoading || privateSwapStep) && (
              <div style={{ marginBottom: 10, padding: "8px 12px", background: "rgba(167,139,250,.08)", border: "1px solid rgba(167,139,250,.2)", borderRadius: 8, fontSize: 11.5, color: "#a78bfa", display: "flex", alignItems: "center", gap: 8 }}>
                <span className="spin" style={{ display: "inline-block", width: 10, height: 10, border: "2px solid rgba(167,139,250,.2)", borderTopColor: "#a78bfa", borderRadius: "50%", flexShrink: 0 }} />
                {privateSwapStep === "withdraw"
                  ? "Step 1/2 — Withdrawing from ETA via Arcium MPC… (10–30s)"
                  : "Step 2/2 — Creating private intent on-chain…"}
              </div>
            )}

            <button
              disabled={psLoading || !psFromToken || !psToToken || !psAmount || !psMinFill || parseFloat(psAmount) <= 0}
              onClick={async () => {
                if (!psFromToken || !psToToken || !psAmount || !psMinFill) return;
                setPsLoading(true);
                setPsResult(null);
                setPsError(null);
                try {
                  const result = await privateSwap(psFromToken, psToToken, psAmount, psMinFill, psWindow);
                  setPsResult({ sig: result.signature, pda: result.intentPDA });
                  setPsAmount("");
                  setPsMinFill("");
                  refreshBalances();
                } catch (e: any) {
                  setPsError(e?.message ?? "Private swap failed");
                } finally {
                  setPsLoading(false);
                }
              }}
              style={{
                ...btn("#a78bfa", "rgba(124,58,237,.15)"),
                width: "100%",
                opacity: (psLoading || !psFromToken || !psToToken || !psAmount || !psMinFill || parseFloat(psAmount) <= 0) ? 0.4 : 1,
                justifyContent: "center",
              }}
            >
              {psLoading ? "Processing…" : "🔄 Private Swap →"}
            </button>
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
                : "Withdraw from your encrypted account to any Solana address."}
            </div>

            {/* Custom destination for unshield */}
            {activeTab === "unshield" && (
              <div style={{ marginBottom: 14 }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: "#475569", marginBottom: 6, letterSpacing: ".05em", textTransform: "uppercase" }}>
                  Destination address
                </div>
                <input
                  type="text"
                  placeholder="Leave blank to send to your main wallet"
                  value={destAddr}
                  onChange={e => setDestAddr(e.target.value)}
                  style={{
                    width: "100%", padding: "8px 12px", borderRadius: 9, boxSizing: "border-box",
                    border: "1px solid rgba(255,255,255,.08)", background: "rgba(10,14,26,.7)",
                    color: "#f1f5f9", fontSize: 11.5, fontFamily: "JetBrains Mono, monospace", outline: "none",
                  }}
                />
                {destAddr && (
                  <div style={{ marginTop: 5, fontSize: 10.5, color: "#f59e0b" }}>
                    ⚠ Funds will go to this address — double-check it before unshielding
                  </div>
                )}
                {!destAddr && (
                  <div style={{ marginTop: 5, fontSize: 10.5, color: "#475569" }}>
                    💡 Tip: send to a fresh wallet for maximum privacy — breaks the on-chain link
                  </div>
                )}
              </div>
            )}

            {isShielding && (
              <div style={{ marginBottom: 12, padding: "8px 12px", background: "rgba(167,139,250,.08)", border: "1px solid rgba(167,139,250,.2)", borderRadius: 8, fontSize: 11.5, color: "#a78bfa", display: "flex", alignItems: "center", gap: 8 }}>
                <span className="spin" style={{ display: "inline-block", width: 10, height: 10, border: "2px solid rgba(167,139,250,.2)", borderTopColor: "#a78bfa", borderRadius: "50%", flexShrink: 0 }} />
                {activeTab === "shield"
                  ? shieldStep === "step2"
                    ? "Step 2/2 — Arcium MPC encrypting deposit into ETA… (may take 10–30s)"
                    : "Step 1/2 — Signing SPL transfer in Phantom… (approve the popup)"
                  : shieldStep === "step2"
                    ? `Step 2/2 — Transferring to ${destAddr.trim() ? destAddr.trim().slice(0,8) + "…" : "your main wallet"}…`
                    : "Step 1/2 — Arcium MPC decrypting from ETA… (may take 10–30s)"}
              </div>
            )}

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
                      else await unshield(token.mint.toBase58(), token.decimals, amt, destAddr.trim() || undefined);
                      setShieldInputs(p => ({ ...p, [token.mint.toBase58()]: "" }));
                    }}
                    style={{
                      ...btn("#a78bfa", "rgba(124,58,237,.15)"),
                      padding: "5px 12px", fontSize: 11,
                      opacity: !input || parseFloat(input) <= 0 || isShielding ? 0.4 : 1,
                    }}
                  >
                    {isShielding
                      ? shieldStep === "step2" ? "🔐 Encrypting…" : "⬆ Sending…"
                      : activeTab === "shield" ? "Shield" : "Unshield"}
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

const inputStyle: React.CSSProperties = {
  padding: "6px 10px", borderRadius: 8,
  border: "1px solid rgba(255,255,255,.08)", background: "rgba(10,14,26,.7)",
  color: "#f1f5f9", fontSize: 12, fontFamily: "JetBrains Mono, monospace", outline: "none",
};

const selectStyle: React.CSSProperties = {
  padding: "6px 10px", borderRadius: 8,
  border: "1px solid rgba(255,255,255,.08)", background: "rgba(10,14,26,.9)",
  color: "#f1f5f9", fontSize: 12, fontFamily: "Inter, sans-serif", outline: "none",
  cursor: "pointer",
};
