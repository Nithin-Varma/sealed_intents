"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ILogo, IWallet, PulseDot } from "./Icons";
import { useWallet } from "@solana/wallet-adapter-react";
import { useConnection } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";

const NAV_ITEMS = [
  { id: "home",    label: "Home",    href: "/" },
  { id: "swap",    label: "Swap",    href: "/swap" },
  { id: "intents", label: "Intents", href: "/my-intents" },
  { id: "privacy", label: "Privacy", href: "/privacy" },
  // { id: "auction", label: "Auction", href: "/auction" },
];

function pathToId(pathname: string): string {
  if (pathname === "/")           return "home";
  if (pathname === "/swap")       return "swap";
  if (pathname === "/my-intents") return "intents";
  if (pathname === "/privacy")    return "privacy";
  if (pathname === "/auction")    return "auction";
  return "home";
}

/* Hamburger icon — 3 lines */
function HamburgerIcon({ open }: { open: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
      {open ? (
        <>
          <line x1="3" y1="3" x2="13" y2="13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          <line x1="13" y1="3" x2="3" y2="13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </>
      ) : (
        <>
          <line x1="2" y1="4.5" x2="14" y2="4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          <line x1="2" y1="8"   x2="14" y2="8"   stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          <line x1="2" y1="11.5" x2="14" y2="11.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}

/* Copy icon */
function ICopy({ s = 14 }: { s?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 16 16" fill="none">
      <rect x="5" y="5" width="9" height="9" rx="1.5" stroke="currentColor" strokeWidth="1.4" />
      <path d="M3 11H2.5A1.5 1.5 0 0 1 1 9.5v-7A1.5 1.5 0 0 1 2.5 1h7A1.5 1.5 0 0 1 11 2.5V3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

/* Check icon */
function ICheck({ s = 14 }: { s?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 16 16" fill="none">
      <path d="M3 8.5L6.5 12L13 5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/* Power/disconnect icon */
function IPower({ s = 13 }: { s?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 16 16" fill="none">
      <path d="M8 1v6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M5 3.1A6 6 0 1 0 11 3.1" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

export default function Nav() {
  const [scrolled,    setScrolled]    = useState(false);
  const [menuOpen,    setMenuOpen]    = useState(false);
  const [walletOpen,  setWalletOpen]  = useState(false);
  const [solBalance,  setSolBalance]  = useState<string | null>(null);
  const [copied,      setCopied]      = useState(false);
  const walletRef = useRef<HTMLDivElement>(null);

  const pathname  = usePathname();
  const activeId  = pathToId(pathname);
  const { publicKey, disconnect } = useWallet();
  const { connection } = useConnection();
  const { setVisible } = useWalletModal();

  /* Scroll shadow */
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    window.addEventListener("scroll", onScroll);
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  /* Close menu on route change */
  useEffect(() => { setMenuOpen(false); setWalletOpen(false); }, [pathname]);

  /* Prevent body scroll when mobile menu is open */
  useEffect(() => {
    document.body.style.overflow = menuOpen ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [menuOpen]);

  /* Click outside → close wallet popover */
  useEffect(() => {
    if (!walletOpen) return;
    const handler = (e: MouseEvent) => {
      if (walletRef.current && !walletRef.current.contains(e.target as Node)) {
        setWalletOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [walletOpen]);

  /* Fetch SOL balance when popover opens */
  const fetchBalance = useCallback(async () => {
    if (!publicKey) return;
    try {
      const lamports = await connection.getBalance(publicKey, "confirmed");
      setSolBalance((lamports / 1_000_000_000).toFixed(4));
    } catch { /* ignore */ }
  }, [connection, publicKey]);

  useEffect(() => {
    if (walletOpen) fetchBalance();
  }, [walletOpen, fetchBalance]);

  /* Copy address */
  const copyAddr = useCallback(() => {
    if (!publicKey) return;
    navigator.clipboard.writeText(publicKey.toBase58()).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }, [publicKey]);

  const addr      = publicKey?.toBase58();
  const shortAddr = addr ? `${addr.slice(0, 4)}…${addr.slice(-4)}` : null;

  return (
    <>
      <nav
        style={{
          position: "sticky", top: 0, zIndex: 100,
          background: scrolled ? "rgba(7,8,12,0.90)" : "rgba(7,8,12,0.65)",
          backdropFilter: "blur(20px) saturate(140%)",
          WebkitBackdropFilter: "blur(20px) saturate(140%)",
          borderBottom: "1px solid var(--hair)",
          transition: "background 200ms",
        }}
      >
        <div
          className="container"
          style={{ display: "flex", alignItems: "center", justifyContent: "space-between", height: 72, padding: "0 24px" }}
        >
          {/* Logo */}
          <Link href="/" style={{ display: "flex", alignItems: "center", gap: 9, background: "none", border: "none", cursor: "pointer", padding: 0, textDecoration: "none" }}>
            <ILogo s={22} />
            <span style={{ fontWeight: 550, fontSize: 14.5, letterSpacing: "-0.02em", color: "var(--text)" }}>
              parley<span style={{ color: "var(--text-mute)" }}>Swap</span>
            </span>
            <span className="pill hide-mobile" style={{ height: 18, fontSize: 9.5, padding: "0 6px", marginLeft: 4 }}>devnet</span>
          </Link>

          {/* Center nav pill — desktop only */}
          <div
            className="nav-pill"
            style={{ gap: 32, padding: 4, background: "var(--bg-elev-1)", border: "1px solid var(--hair-strong)", borderRadius: "var(--r-4)" }}
          >
            {NAV_ITEMS.map((item) => {
              const active = activeId === item.id;
              return (
                <Link
                  key={item.id}
                  href={item.href}
                  style={{
                    position: "relative", background: active ? "var(--bg-elev-3)" : "none",
                    border: `1px solid ${active ? "var(--hair-stronger)" : "transparent"}`,
                    borderRadius: "var(--r-3)", cursor: "pointer",
                    fontSize: 13, fontWeight: active ? 550 : 450, padding: "8px 12px",
                    color: active ? "var(--text)" : "var(--text-mute)",
                    transition: "color 200ms, background 200ms",
                    textDecoration: "none",
                    display: "inline-flex", alignItems: "center",
                  }}
                  onMouseEnter={(e) => { if (!active) (e.currentTarget as HTMLElement).style.color = "var(--text)"; }}
                  onMouseLeave={(e) => { if (!active) (e.currentTarget as HTMLElement).style.color = "var(--text-mute)"; }}
                >
                  {item.label}
                </Link>
              );
            })}
          </div>

          {/* Right: wallet + hamburger */}
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {shortAddr ? (
              /* Wallet popover anchor */
              <div ref={walletRef} style={{ position: "relative" }}>
                <button
                  onClick={() => setWalletOpen((o) => !o)}
                  className="btn btn-secondary"
                  style={{ height: 34, display: "flex", alignItems: "center", gap: 6 }}
                >
                  <PulseDot size={6} />
                  <span className="mono tabular" style={{ fontSize: 12 }}>{shortAddr}</span>
                </button>

                {walletOpen && (
                  <div
                    style={{
                      position: "absolute", top: "calc(100% + 8px)", right: 0,
                      width: 260, zIndex: 200,
                      background: "var(--bg-elev-2)",
                      border: "1px solid var(--hair-stronger)",
                      borderRadius: "var(--r-5)",
                      boxShadow: "0 16px 40px rgba(0,0,0,0.5)",
                      overflow: "hidden",
                      animation: "fadeIn 120ms ease both",
                    }}
                  >
                    {/* Header — address + copy */}
                    <div style={{ padding: "14px 16px 12px", borderBottom: "1px solid var(--hair)" }}>
                      <div style={{ fontSize: 10, color: "var(--text-dim)", letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 8 }}>Wallet</div>
                      <button
                        onClick={copyAddr}
                        style={{
                          display: "flex", alignItems: "center", justifyContent: "space-between",
                          width: "100%", background: copied ? "var(--bg-elev-3)" : "var(--bg-elev-1)",
                          border: "1px solid var(--hair-strong)", borderRadius: "var(--r-3)",
                          padding: "8px 10px", cursor: "pointer",
                          transition: "background 150ms",
                        }}
                        onMouseEnter={(e) => { if (!copied) (e.currentTarget as HTMLElement).style.background = "var(--bg-elev-3)"; }}
                        onMouseLeave={(e) => { if (!copied) (e.currentTarget as HTMLElement).style.background = "var(--bg-elev-1)"; }}
                      >
                        <span className="mono" style={{ fontSize: 12, color: "var(--text)", letterSpacing: "0.01em" }}>
                          {addr ? `${addr.slice(0, 6)}…${addr.slice(-6)}` : ""}
                        </span>
                        <span style={{ color: copied ? "var(--iris-300)" : "var(--text-mute)", transition: "color 150ms" }}>
                          {copied ? <ICheck s={13} /> : <ICopy s={13} />}
                        </span>
                      </button>
                      {copied && (
                        <div style={{ fontSize: 10, color: "var(--iris-300)", marginTop: 5, textAlign: "center" }}>
                          Address copied!
                        </div>
                      )}
                    </div>

                    {/* SOL balance */}
                    <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--hair)", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                      <span style={{ fontSize: 12, color: "var(--text-mute)" }}>SOL balance</span>
                      <span style={{ fontSize: 13, fontWeight: 550, color: "var(--text)", fontVariantNumeric: "tabular-nums" }}>
                        {solBalance !== null ? solBalance : "—"}
                      </span>
                    </div>

                    {/* Disconnect */}
                    <div style={{ padding: 8 }}>
                      <button
                        onClick={() => { disconnect(); setWalletOpen(false); }}
                        style={{
                          display: "flex", alignItems: "center", gap: 8, width: "100%",
                          padding: "10px 12px", borderRadius: "var(--r-3)",
                          background: "none", border: "none", cursor: "pointer",
                          fontSize: 13, color: "var(--red, #f87171)",
                          transition: "background 150ms",
                        }}
                        onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.background = "rgba(248,113,113,0.08)"; }}
                        onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.background = "none"; }}
                      >
                        <IPower s={13} />
                        Disconnect
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <button
                onClick={() => setVisible(true)}
                className="btn btn-primary"
                style={{ height: 34, display: "flex", alignItems: "center", gap: 6 }}
              >
                <IWallet s={13} />
                Connect
              </button>
            )}

            {/* Hamburger — mobile only */}
            <button
              className="nav-hamburger"
              onClick={() => setMenuOpen((o) => !o)}
              aria-label={menuOpen ? "Close menu" : "Open menu"}
            >
              <HamburgerIcon open={menuOpen} />
            </button>
          </div>
        </div>
      </nav>

      {/* Mobile menu overlay */}
      {menuOpen && (
        <div
          className="mobile-menu-overlay"
          style={{ top: 56 }}
        >
          <div style={{ padding: "16px 20px" }}>
            {/* Wallet status */}
            {shortAddr && (
              <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "12px 16px", background: "var(--bg-elev-2)", border: "1px solid var(--hair-strong)", borderRadius: "var(--r-5)", marginBottom: 16 }}>
                <PulseDot size={6} />
                <span className="mono tabular" style={{ fontSize: 13, flex: 1 }}>{shortAddr}</span>
                <button onClick={disconnect} className="btn btn-ghost" style={{ height: 28, fontSize: 12, padding: "0 8px" }}>Disconnect</button>
              </div>
            )}

            {/* Nav links */}
            <nav style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              {NAV_ITEMS.map((item) => {
                const active = activeId === item.id;
                return (
                  <Link
                    key={item.id}
                    href={item.href}
                    style={{
                      display: "flex", alignItems: "center", gap: 12,
                      padding: "14px 16px",
                      background: active ? "var(--bg-elev-2)" : "transparent",
                      border: `1px solid ${active ? "var(--hair-stronger)" : "transparent"}`,
                      borderRadius: "var(--r-5)",
                      fontSize: 16, fontWeight: active ? 550 : 450,
                      color: active ? "var(--text)" : "var(--text-mute)",
                      textDecoration: "none",
                      transition: "all 150ms",
                    }}
                  >
                    {active && <div style={{ width: 4, height: 4, borderRadius: "50%", background: "var(--iris-300)" }} />}
                    {item.label}
                    {active && <span className="pill pill-iris" style={{ marginLeft: "auto", height: 18, fontSize: 9.5, padding: "0 6px" }}>active</span>}
                  </Link>
                );
              })}
            </nav>

            {/* Footer actions */}
            <div style={{ marginTop: 32, paddingTop: 20, borderTop: "1px solid var(--hair-strong)" }}>
              {!shortAddr && (
                <button
                  onClick={() => { setVisible(true); setMenuOpen(false); }}
                  className="btn btn-primary"
                  style={{ width: "100%", height: 48, fontSize: 15, display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}
                >
                  <IWallet s={16} />Connect wallet
                </button>
              )}
              <div style={{ marginTop: 16, fontSize: 11, color: "var(--text-dim)", textAlign: "center", letterSpacing: "0.05em" }}>
                parleySwap · sealed bids for Solana · devnet
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
