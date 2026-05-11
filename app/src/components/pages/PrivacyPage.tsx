"use client";

import { useUmbra } from "@/lib/useUmbra";
import { useTokenBalances, fmtBal } from "@/lib/useTokenBalances";
import { toBaseUnits, UMBRA_SHIELDABLE_TOKENS } from "@/lib/tokens";
import { useState, useCallback, useEffect, useMemo } from "react";
import {
  ILock, IShield, IArrow, ICheck, ICopy, IEye, IEyeOff, IBolt, IX, IRefresh, PulseDot,
} from "@/components/Icons";
import { TokenIcon } from "@/components/TokenSelector";

type ModalType = "shield" | "unshield" | "psswap" | null;

const MAX_VISIBLE = 5;

/* ── Modal wrapper ── */
function Modal({ title, sub, onClose, children }: { title: string; sub: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div
      onClick={onClose}
      style={{ position: "fixed", inset: 0, zIndex: 200, background: "rgba(0,0,0,0.6)", backdropFilter: "blur(6px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16, animation: "fadeIn 150ms ease both" }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="jewel fade-up"
        style={{ width: "100%", maxWidth: 480, maxHeight: "90vh", overflowY: "auto", position: "relative" }}
      >
        {/* Header */}
        <div style={{ padding: "20px 24px 16px", borderBottom: "1px solid var(--hair-strong)", display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
          <div>
            <div style={{ fontSize: 16, fontWeight: 550, letterSpacing: "-0.015em", marginBottom: 3 }}>{title}</div>
            <div style={{ fontSize: 12, color: "var(--text-mute)" }}>{sub}</div>
          </div>
          <button onClick={onClose} className="btn btn-ghost" style={{ width: 32, height: 32, padding: 0, flexShrink: 0 }}>
            <IX s={11} />
          </button>
        </div>
        <div style={{ padding: "20px 24px 24px" }}>{children}</div>
      </div>
    </div>
  );
}

/* ── Shield modal ── */
function ShieldModal({
  onClose, shield, unshield, mode,
  shieldedBalances, publicBalances, isShielding, shieldStep,
}: {
  onClose: () => void;
  shield: (mint: string, dec: number, amt: bigint) => Promise<void>;
  unshield: (mint: string, dec: number, amt: bigint, dest?: string) => Promise<void>;
  mode: "shield" | "unshield";
  shieldedBalances: { mint: string; symbol: string; amount: string; raw: bigint }[];
  publicBalances: Record<string, string>;
  isShielding: boolean;
  shieldStep: string | null;
}) {
  const [inputs,   setInputs]   = useState<Record<string, string>>({});
  const [destAddr, setDestAddr] = useState("");

  return (
    <Modal
      title={mode === "shield" ? "Shield tokens" : "Unshield tokens"}
      sub={mode === "shield" ? "Move from public wallet into your encrypted ETA" : "Withdraw from ETA to any Solana address"}
      onClose={onClose}
    >
      {mode === "unshield" && (
        <div style={{ marginBottom: 18 }}>
          <div className="eyebrow" style={{ marginBottom: 6 }}>Destination address</div>
          <input
            type="text"
            placeholder="Leave blank → your main wallet"
            value={destAddr}
            onChange={(e) => setDestAddr(e.target.value)}
            className="input"
            style={{ height: 40, fontFamily: "var(--font-mono)", fontSize: 12 }}
          />
          <div style={{ marginTop: 5, fontSize: 10.5, color: destAddr ? "var(--warn)" : "var(--text-dim)" }}>
            {destAddr ? "⚠ Double-check this address — funds go here permanently" : "Tip: use a fresh wallet for maximum privacy"}
          </div>
        </div>
      )}

      {isShielding && (
        <div style={{ marginBottom: 14, padding: "8px 12px", background: "var(--iris-25)", border: "1px solid var(--iris-100)", borderRadius: 8, fontSize: 11.5, color: "var(--iris-300)", display: "flex", alignItems: "center", gap: 8 }}>
          <span className="spin" style={{ display: "inline-block", width: 10, height: 10, border: "2px solid var(--iris-50)", borderTopColor: "var(--iris-300)", borderRadius: "50%", flexShrink: 0 }} />
          {mode === "shield"
            ? (shieldStep === "step2" ? "Step 2/2 — Arcium MPC encrypting… (10–30s)" : "Step 1/2 — Signing SPL transfer…")
            : (shieldStep === "step2" ? `Step 2/2 — Sending to ${destAddr ? destAddr.slice(0, 8) + "…" : "main wallet"}…` : "Step 1/2 — Arcium MPC decrypting… (10–30s)")}
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {UMBRA_SHIELDABLE_TOKENS.map((token) => {
          const sb     = shieldedBalances.find((b) => b.mint === token.mint.toBase58());
          const pubBal = publicBalances[token.symbol] ?? "0";
          const maxAmt = mode === "shield" ? pubBal : (sb?.amount ?? "0");
          const input  = inputs[token.mint.toBase58()] ?? "";

          return (
            <div key={token.mint.toBase58()} style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 14px", background: "var(--bg-elev-2)", border: "1px solid var(--hair-strong)", borderRadius: "var(--r-4)" }}>
              <TokenIcon tok={token} size={32} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 550, marginBottom: 2 }}>{token.symbol}</div>
                <div style={{ fontSize: 11, color: "var(--text-dim)" }}>
                  {mode === "shield" ? `Wallet: ${fmtBal(pubBal)}` : `Shielded: ${fmtBal(sb?.amount ?? "0")}`}
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <input
                  type="number"
                  placeholder="0.00"
                  value={input}
                  onChange={(e) => setInputs((p) => ({ ...p, [token.mint.toBase58()]: e.target.value }))}
                  style={{ width: 88, padding: "6px 10px", borderRadius: 8, border: "1px solid var(--hair-strong)", background: "var(--bg-elev-3)", color: "var(--text)", fontSize: 13, fontFamily: "var(--font-mono)", outline: "none" }}
                />
                <button
                  onClick={() => setInputs((p) => ({ ...p, [token.mint.toBase58()]: maxAmt }))}
                  style={{ fontSize: 10, color: "var(--iris-300)", background: "none", border: "none", cursor: "pointer", padding: "0 2px", fontWeight: 600 }}
                >MAX</button>
                <button
                  disabled={!input || parseFloat(input) <= 0 || isShielding}
                  onClick={async () => {
                    if (!input) return;
                    const amt = toBaseUnits(input, token.decimals);
                    if (mode === "shield") await shield(token.mint.toBase58(), token.decimals, amt);
                    else await unshield(token.mint.toBase58(), token.decimals, amt, destAddr.trim() || undefined);
                    setInputs((p) => ({ ...p, [token.mint.toBase58()]: "" }));
                  }}
                  className="btn btn-secondary"
                  style={{ height: 32, fontSize: 12, opacity: !input || parseFloat(input) <= 0 || isShielding ? 0.4 : 1, display: "inline-flex", alignItems: "center", gap: 4 }}
                >
                  {isShielding
                    ? (shieldStep === "step2" ? "…" : "…")
                    : mode === "shield"
                    ? <><IShield s={11} />Shield</>
                    : <><IArrow s={11} r={180} />Unshield</>}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </Modal>
  );
}

/* ── Private swap modal ── */
function PrivateSwapModal({
  onClose, privateSwap, refreshBalances,
  shieldedBalances, privateSwapStep,
}: {
  onClose: () => void;
  privateSwap: (from: ReturnType<typeof UMBRA_SHIELDABLE_TOKENS[0]["mint"]["toBase58"]> extends string ? typeof UMBRA_SHIELDABLE_TOKENS[number] : never, to: typeof UMBRA_SHIELDABLE_TOKENS[number], amt: string, fill: string, win: string) => Promise<{ signature: string; intentPDA: string }>;
  refreshBalances: () => Promise<void>;
  shieldedBalances: { mint: string; symbol: string; amount: string; raw: bigint }[];
  privateSwapStep: string | null;
}) {
  const psAvailableFrom = useMemo(
    () => shieldedBalances.filter((b) => b.raw > 0n && b.symbol !== "SOL"),
    [shieldedBalances],
  );

  const [psFromMint, setPsFromMint] = useState(() => psAvailableFrom[0]?.mint ?? "");
  const [psToMint,   setPsToMint]   = useState("");
  const [psAmount,   setPsAmount]   = useState("");
  const [psMinFill,  setPsMinFill]  = useState("");
  const [psWindow,   setPsWindow]   = useState("30s");
  const [result,     setResult]     = useState<string | null>(null);
  const [err,        setErr]        = useState<string | null>(null);
  const [loading,    setLoading]    = useState(false);

  useEffect(() => {
    const other = UMBRA_SHIELDABLE_TOKENS.find((t) => t.mint.toBase58() !== psFromMint && t.symbol !== "SOL");
    if (other && (!psToMint || psToMint === psFromMint)) setPsToMint(other.mint.toBase58());
  }, [psFromMint, psToMint]);

  const fromToken = UMBRA_SHIELDABLE_TOKENS.find((t) => t.mint.toBase58() === psFromMint);
  const toToken   = UMBRA_SHIELDABLE_TOKENS.find((t) => t.mint.toBase58() === psToMint);
  const fromBal   = shieldedBalances.find((b) => b.mint === psFromMint);

  const canSubmit = !loading && !!fromToken && !!toToken && !!psAmount && !!psMinFill && parseFloat(psAmount) > 0;

  return (
    <Modal
      title="Private swap"
      sub="Swap inside your ETA — no wallet popup, no on-chain link"
      onClose={onClose}
    >
      {result && (
        <div style={{ marginBottom: 14, padding: "10px 14px", background: "var(--pos-dim)", border: "1px solid rgba(74,222,128,0.22)", borderRadius: 10, fontSize: 12.5, color: "var(--pos)" }}>
          ✓ Intent created — solver will fill your swap privately.
        </div>
      )}
      {err && (
        <div style={{ marginBottom: 14, padding: "10px 14px", background: "var(--neg-dim)", border: "1px solid rgba(244,113,116,0.22)", borderRadius: 10, fontSize: 12.5, color: "var(--neg)" }}>
          ⚠ {err}
        </div>
      )}

      {psAvailableFrom.length === 0 ? (
        <div style={{ padding: "32px 0", textAlign: "center", fontSize: 13, color: "var(--text-dim)" }}>
          No shielded tokens. Shield some tokens first.
        </div>
      ) : (
        <>
          {/* From */}
          <div style={{ marginBottom: 8 }}>
            <div style={{ fontSize: 11.5, color: "var(--text-mute)", marginBottom: 6 }}>From ETA</div>
            <div style={{ background: "var(--bg-elev-2)", border: "1px solid var(--hair-strong)", borderRadius: "var(--r-4)", overflow: "hidden" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 12px", borderBottom: "1px solid var(--hair)" }}>
                <span style={{ fontSize: 11, color: "var(--text-dim)" }}>Token</span>
                <select value={psFromMint} onChange={(e) => setPsFromMint(e.target.value)} style={{ padding: "4px 8px", borderRadius: 6, border: "1px solid var(--hair-strong)", background: "var(--bg-elev-3)", color: "var(--text)", fontSize: 12, outline: "none", cursor: "pointer" }}>
                  {psAvailableFrom.map((b) => (
                    <option key={b.mint} value={b.mint}>{b.symbol} ({b.amount})</option>
                  ))}
                </select>
              </div>
              <div style={{ padding: "8px 12px" }}>
                <input
                  value={psAmount}
                  onChange={(e) => setPsAmount(e.target.value)}
                  placeholder="0.00"
                  className="mono tabular"
                  style={{ width: "100%", fontSize: 28, fontWeight: 500, color: "var(--text)", letterSpacing: "-0.025em", background: "transparent", border: "none", outline: "none" }}
                />
              </div>
            </div>
            {fromBal && <div style={{ fontSize: 11, color: "var(--text-dim)", marginTop: 4 }}>Max: {fromBal.amount}</div>}
          </div>

          {/* Arrow */}
          <div style={{ display: "flex", justifyContent: "center", margin: "6px 0" }}>
            <div style={{ width: 30, height: 30, borderRadius: "50%", background: "var(--iris-25)", border: "1px solid var(--iris-100)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--iris-300)" }}>
              <IArrow s={12} />
            </div>
          </div>

          {/* To */}
          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 11.5, color: "var(--text-mute)", marginBottom: 6 }}>To ETA · min fill</div>
            <div style={{ background: "var(--bg-elev-2)", border: "1px solid var(--hair-strong)", borderRadius: "var(--r-4)", overflow: "hidden" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 12px", borderBottom: "1px solid var(--hair)", gap: 8 }}>
                <span style={{ fontSize: 11, color: "var(--text-dim)" }}>Token · window</span>
                <div style={{ display: "flex", gap: 6 }}>
                  <select value={psToMint} onChange={(e) => setPsToMint(e.target.value)} style={{ padding: "4px 8px", borderRadius: 6, border: "1px solid var(--hair-strong)", background: "var(--bg-elev-3)", color: "var(--text)", fontSize: 12, outline: "none", cursor: "pointer" }}>
                    {UMBRA_SHIELDABLE_TOKENS.filter((t) => t.mint.toBase58() !== psFromMint && t.symbol !== "SOL").map((t) => (
                      <option key={t.mint.toBase58()} value={t.mint.toBase58()}>{t.symbol}</option>
                    ))}
                  </select>
                  <select value={psWindow} onChange={(e) => setPsWindow(e.target.value)} style={{ padding: "4px 6px", borderRadius: 6, border: "1px solid var(--hair-strong)", background: "var(--bg-elev-3)", color: "var(--text)", fontSize: 11, outline: "none", cursor: "pointer" }}>
                    {["15s", "30s", "60s"].map((w) => <option key={w} value={w}>{w}</option>)}
                  </select>
                </div>
              </div>
              <div style={{ padding: "8px 12px" }}>
                <input
                  value={psMinFill}
                  onChange={(e) => setPsMinFill(e.target.value)}
                  placeholder="0.00"
                  className="mono tabular"
                  style={{ width: "100%", fontSize: 28, fontWeight: 500, color: "var(--text)", letterSpacing: "-0.025em", background: "transparent", border: "none", outline: "none" }}
                />
              </div>
            </div>
          </div>

          {(loading || privateSwapStep) && (
            <div style={{ marginBottom: 14, padding: "8px 12px", background: "var(--iris-25)", border: "1px solid var(--iris-100)", borderRadius: 8, fontSize: 11.5, color: "var(--iris-300)", display: "flex", alignItems: "center", gap: 8 }}>
              <span className="spin" style={{ display: "inline-block", width: 10, height: 10, border: "2px solid var(--iris-50)", borderTopColor: "var(--iris-300)", borderRadius: "50%", flexShrink: 0 }} />
              {privateSwapStep === "withdraw" ? "Step 1/2 — Withdrawing from ETA via Arcium MPC… (10–30s)" : "Step 2/2 — Creating private intent on-chain…"}
            </div>
          )}

          <button
            disabled={!canSubmit}
            onClick={async () => {
              if (!fromToken || !toToken || !psAmount || !psMinFill) return;
              setLoading(true); setResult(null); setErr(null);
              try {
                const res = await privateSwap(fromToken as typeof UMBRA_SHIELDABLE_TOKENS[number], toToken, psAmount, psMinFill, psWindow);
                setResult(res.intentPDA);
                setPsAmount(""); setPsMinFill("");
                await refreshBalances();
              } catch (e: unknown) {
                const error = e as { message?: string };
                setErr(error?.message ?? "Private swap failed");
              } finally {
                setLoading(false);
              }
            }}
            className="btn btn-primary btn-xl"
            style={{ width: "100%", opacity: canSubmit ? 1 : 0.4, display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}
          >
            <ILock s={13} />{loading ? "Processing…" : "Execute private swap"}
          </button>
        </>
      )}
    </Modal>
  );
}

/* ═══════════════════════════════════════════════════ */
export default function PrivacyPage() {
  const {
    status, error, umbraAddress,
    shieldedBalances, derivedBalances, init, register,
    shield, shieldFromSwap, unshield, privateSwap, refreshBalances, refreshDerived,
    isShielding, isAutoShielding, shieldStep, privateSwapStep,
  } = useUmbra();

  const publicBalances = useTokenBalances();
  const [modal,        setModal]        = useState<ModalType>(null);
  const [copied,       setCopied]       = useState(false);
  const [hideBalances, setHideBalances] = useState(false);
  const [showAllTok,   setShowAllTok]   = useState(false);

  const copyAddress = useCallback(() => {
    if (!umbraAddress) return;
    navigator.clipboard.writeText(umbraAddress).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800); });
  }, [umbraAddress]);

  const isReady    = status === "ready";
  const isBusy     = ["initializing", "registering"].includes(status);
  const needsSetup = status === "unregistered";

  const totalUsd = shieldedBalances.reduce((s, b) => {
    const t = UMBRA_SHIELDABLE_TOKENS.find((x) => x.mint.toBase58() === b.mint);
    return s + (t ? parseFloat(b.amount) * t.price : 0);
  }, 0);

  const hasPending = derivedBalances.some((b) => b.raw > 0n);
  const hasPositiveBalance = shieldedBalances.some((b) => b.raw > 0n);

  // Tokens: non-zero first, then zeros. Cap at MAX_VISIBLE unless expanded.
  const sortedTokens = useMemo(() => {
    const pos  = shieldedBalances.filter((b) => b.raw > 0n);
    const zero = shieldedBalances.filter((b) => b.raw === 0n);
    return [...pos, ...zero];
  }, [shieldedBalances]);

  const visibleTokens = showAllTok ? sortedTokens : sortedTokens.slice(0, MAX_VISIBLE);
  const hiddenCount   = Math.max(0, sortedTokens.length - MAX_VISIBLE);

  useEffect(() => {
    if (!isReady) return;
    refreshDerived();
    const id = setInterval(refreshDerived, 15_000);
    return () => clearInterval(id);
  }, [isReady, refreshDerived]);

  const handleRefresh = useCallback(async () => {
    await Promise.all([refreshBalances(), refreshDerived()]);
  }, [refreshBalances, refreshDerived]);

  return (
    <div className="container-tight fade-up" style={{ paddingTop: 24, paddingBottom: 48 }}>

      {/* Page header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 24, flexWrap: "wrap", gap: 12 }}>
        <div>
          <div className="eyebrow" style={{ marginBottom: 6, display: "flex", alignItems: "center", gap: 6 }}>
            <ILock s={10} /> Umbra · Arcium MPC
          </div>
          <h1 style={{ fontSize: 26, fontWeight: 550, letterSpacing: "-0.025em" }}>Private vault</h1>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {isReady && (
            <>
              <span style={{ display: "flex", alignItems: "center", gap: 6, padding: "5px 10px", background: "var(--pos-dim)", border: "1px solid rgba(74,222,128,0.22)", borderRadius: "var(--r-3)", fontSize: 11, color: "var(--pos)" }}>
                <PulseDot color="var(--pos)" size={5} />Vault active
              </span>
              <button onClick={handleRefresh} className="btn btn-secondary" style={{ height: 32, display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                <IRefresh s={11} />Refresh
              </button>
            </>
          )}
        </div>
      </div>

      {/* ── Not connected ── */}
      {status === "idle" && (
        <div className="jewel" style={{ padding: "56px 32px", textAlign: "center" }}>
          <div style={{ width: 56, height: 56, borderRadius: "50%", background: "var(--iris-25)", border: "1px solid var(--iris-100)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--iris-300)", margin: "0 auto 20px" }}>
            <ILock s={22} />
          </div>
          <h2 style={{ fontSize: 20, fontWeight: 550, marginBottom: 8 }}>Connect Umbra</h2>
          <p style={{ fontSize: 13.5, color: "var(--text-mute)", maxWidth: 380, margin: "0 auto 24px", lineHeight: 1.6 }}>
            One signature derives your private keypair. No extra wallets needed.
          </p>
          <button onClick={init} className="btn btn-primary btn-lg" style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <ILock s={13} />Connect Umbra
          </button>
        </div>
      )}

      {/* ── Connecting / registering ── */}
      {isBusy && (
        <div className="jewel" style={{ padding: "56px 32px", textAlign: "center" }}>
          <span className="spin" style={{ display: "inline-block", width: 32, height: 32, border: "3px solid var(--iris-50)", borderTopColor: "var(--iris-300)", borderRadius: "50%", marginBottom: 20 }} />
          <div style={{ fontSize: 14, color: "var(--text-mute)" }}>
            {status === "registering" ? "Registering with Umbra…" : "Connecting…"}
          </div>
        </div>
      )}

      {/* ── Needs ETA setup ── */}
      {needsSetup && (
        <div className="jewel" style={{ padding: "56px 32px", textAlign: "center" }}>
          <div style={{ width: 48, height: 48, borderRadius: "50%", background: "var(--warn-dim)", border: "1px solid rgba(244,184,112,0.25)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--warn)", margin: "0 auto 20px" }}>
            <IShield s={20} />
          </div>
          <h2 style={{ fontSize: 20, fontWeight: 550, marginBottom: 8 }}>Set up private account</h2>
          <p style={{ fontSize: 13.5, color: "var(--text-mute)", maxWidth: 380, margin: "0 auto 24px", lineHeight: 1.6 }}>
            Create your Encrypted Token Accounts (ETAs) on Umbra to start shielding.
          </p>
          <button onClick={register} disabled={isBusy} className="btn btn-primary btn-lg" style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <IShield s={13} />Set up private account
          </button>
        </div>
      )}

      {/* ── Error banner ── */}
      {error && (
        <div style={{ marginBottom: 14, padding: "12px 16px", background: "var(--neg-dim)", border: "1px solid rgba(244,113,116,0.22)", borderRadius: "var(--r-4)", fontSize: 12.5, color: "var(--neg)" }}>
          ⚠ {error}
        </div>
      )}

      {/* ── READY: single vault card ── */}
      {isReady && (
        <>
          {/* Pending shield banner */}
          {hasPending && (
            <div style={{ padding: "11px 16px", marginBottom: 12, background: "var(--warn-dim)", border: "1px solid rgba(244,184,112,0.22)", borderRadius: "var(--r-4)", display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ color: "var(--warn)", flexShrink: 0, display: "flex" }}><IBolt s={13} /></span>
              <div style={{ flex: 1 }}>
                <span style={{ fontSize: 12.5, fontWeight: 500, color: "var(--warn)" }}>Tokens at derived ATA — visible on-chain. </span>
                <span style={{ fontSize: 12, color: "var(--text-mute)" }}>From a recent private swap.</span>
              </div>
              <button onClick={async () => {
                for (const b of derivedBalances.filter((x) => x.raw > 0n)) {
                  const token = UMBRA_SHIELDABLE_TOKENS.find((t) => t.mint.toBase58() === b.mint);
                  if (token) await shieldFromSwap(b.mint, token.decimals, b.raw);
                }
              }} className="btn btn-secondary" style={{ height: 30, fontSize: 11.5, display: "inline-flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                <IShield s={11} />Shield now
              </button>
            </div>
          )}

          {/* Auto-shield in progress */}
          {isAutoShielding && (
            <div style={{ marginBottom: 12, padding: "9px 14px", background: "var(--iris-25)", border: "1px solid var(--iris-100)", borderRadius: 10, fontSize: 12, color: "var(--iris-300)", display: "flex", alignItems: "center", gap: 8 }}>
              <span className="spin" style={{ display: "inline-block", width: 10, height: 10, border: "2px solid var(--iris-50)", borderTopColor: "var(--iris-300)", borderRadius: "50%", flexShrink: 0 }} />
              Auto-shielding swap receipts into ETA via Arcium MPC… (no action needed)
            </div>
          )}

          {/* ═══ THE MAIN VAULT CARD ═══ */}
          <div className="jewel" style={{ padding: 0, overflow: "hidden", position: "relative" }}>
            {/* Background aurora */}
            <div style={{ position: "absolute", inset: 0, background: "radial-gradient(ellipse 70% 50% at 80% 0%, rgba(167,139,250,0.10), transparent 60%)", pointerEvents: "none" }} />

            {/* ── Balance + Address ── */}
            <div style={{ padding: "28px 28px 24px", position: "relative", borderBottom: "1px solid var(--hair-strong)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 20, flexWrap: "wrap" }}>
                {/* Left: total balance */}
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                    <span className="eyebrow">Shielded balance</span>
                    <button
                      onClick={() => setHideBalances((h) => !h)}
                      className="btn btn-ghost"
                      style={{ height: 20, padding: "0 6px", fontSize: 10.5, display: "inline-flex", alignItems: "center", gap: 3 }}
                    >
                      {hideBalances ? <IEye s={11} /> : <IEyeOff s={11} />}
                      {hideBalances ? "Show" : "Hide"}
                    </button>
                  </div>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 6 }}>
                    <span className="mono tabular" style={{ fontSize: 44, fontWeight: 480, letterSpacing: "-0.035em", color: "var(--text)", lineHeight: 1 }}>
                      {hideBalances ? "••••••" : `$${totalUsd.toFixed(2)}`}
                    </span>
                    <span className="pill pill-iris" style={{ height: 20, display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <ILock s={9} />encrypted
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-dim)" }}>Hidden on-chain · invisible to explorers · MPC-only</div>
                </div>

                {/* Right: ETA address */}
                <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                  <span className="eyebrow" style={{ marginBottom: 2 }}>Private address</span>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 12px", background: "var(--bg-elev-2)", border: "1px solid var(--hair-strong)", borderRadius: "var(--r-3)" }}>
                    <div style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--iris-300)", flexShrink: 0 }} />
                    <span className="mono" style={{ fontSize: 12, color: "var(--text)", letterSpacing: "-0.01em" }}>
                      {umbraAddress ? `${umbraAddress.slice(0, 8)}…${umbraAddress.slice(-6)}` : "—"}
                    </span>
                    <button
                      onClick={copyAddress}
                      className="btn btn-ghost"
                      style={{ height: 20, padding: "0 5px", fontSize: 10.5, color: copied ? "var(--pos)" : "var(--text-mute)", display: "inline-flex", alignItems: "center", gap: 3 }}
                    >
                      {copied ? <ICheck s={10} /> : <ICopy s={10} />}
                      {copied ? "Copied" : "Copy"}
                    </button>
                  </div>
                  <div style={{ fontSize: 10.5, color: "var(--text-faint)" }}>Deterministic · derived from wallet signature</div>
                </div>
              </div>
            </div>

            {/* ── Token balances ── */}
            <div style={{ padding: "6px 0", borderBottom: "1px solid var(--hair-strong)", position: "relative" }}>
              {visibleTokens.map((b, i) => (
                <div
                  key={b.mint}
                  style={{
                    display: "flex", alignItems: "center", gap: 12,
                    padding: "11px 28px",
                    borderBottom: i < visibleTokens.length - 1 ? "1px solid var(--hair)" : "none",
                    transition: "background 120ms",
                  }}
                  onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.background = "var(--bg-elev-2)"; }}
                  onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.background = "transparent"; }}
                >
                  <TokenIcon tok={b.symbol} size={32} />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13, fontWeight: 550, color: "var(--text)", marginBottom: 2 }}>{b.symbol}</div>
                    <div style={{ fontSize: 11, color: "var(--text-dim)" }}>Encrypted</div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div className="mono tabular" style={{ fontSize: 15, color: b.raw > 0n ? "var(--text)" : "var(--text-faint)", fontWeight: b.raw > 0n ? 500 : 400 }}>
                      {hideBalances ? "••••" : b.amount}
                    </div>
                  </div>
                </div>
              ))}

              {/* View more / less */}
              {hiddenCount > 0 && (
                <button
                  onClick={() => setShowAllTok((s) => !s)}
                  style={{ display: "flex", alignItems: "center", gap: 6, width: "100%", padding: "10px 28px", background: "transparent", border: "none", cursor: "pointer", fontSize: 12, color: "var(--text-mute)", transition: "color 150ms" }}
                  onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.color = "var(--text)"; }}
                  onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.color = "var(--text-mute)"; }}
                >
                  <span style={{ fontSize: 11, transform: `rotate(${showAllTok ? 180 : 0}deg)`, display: "inline-block", transition: "transform 200ms" }}>▾</span>
                  {showAllTok ? "Show less" : `View ${hiddenCount} more token${hiddenCount !== 1 ? "s" : ""}`}
                </button>
              )}
            </div>

            {/* ── Action buttons ── */}
            <div style={{ padding: "16px 28px", display: "flex", gap: 10 }}>
              <button
                onClick={() => setModal("shield")}
                className="btn btn-secondary"
                style={{ flex: 1, height: 44, display: "flex", alignItems: "center", justifyContent: "center", gap: 7, fontSize: 13.5, fontWeight: 550 }}
              >
                <IShield s={14} />Shield
              </button>
              <button
                onClick={() => setModal("unshield")}
                className="btn btn-secondary"
                style={{ flex: 1, height: 44, display: "flex", alignItems: "center", justifyContent: "center", gap: 7, fontSize: 13.5, fontWeight: 550, opacity: hasPositiveBalance ? 1 : 0.5 }}
              >
                <IArrow s={14} r={180} />Unshield
              </button>
              <button
                onClick={() => setModal("psswap")}
                className="btn btn-primary"
                style={{ flex: 1, height: 44, display: "flex", alignItems: "center", justifyContent: "center", gap: 7, fontSize: 13.5, fontWeight: 550, opacity: hasPositiveBalance ? 1 : 0.5 }}
              >
                <ILock s={13} />Swap privately
              </button>
            </div>
          </div>
        </>
      )}

      {/* ── Modals ── */}
      {(modal === "shield" || modal === "unshield") && (
        <ShieldModal
          mode={modal}
          onClose={() => setModal(null)}
          shield={shield}
          unshield={unshield}
          shieldedBalances={shieldedBalances}
          publicBalances={publicBalances}
          isShielding={isShielding}
          shieldStep={shieldStep}
        />
      )}

      {modal === "psswap" && (
        <PrivateSwapModal
          onClose={() => setModal(null)}
          privateSwap={privateSwap as Parameters<typeof PrivateSwapModal>[0]["privateSwap"]}
          refreshBalances={refreshBalances}
          shieldedBalances={shieldedBalances}
          privateSwapStep={privateSwapStep}
        />
      )}
    </div>
  );
}
