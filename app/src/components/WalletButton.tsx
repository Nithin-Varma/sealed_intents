"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { useConnection } from "@solana/wallet-adapter-react";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { ILock } from "./Icons";

function truncate(pk: string) {
  return `${pk.slice(0, 4)}…${pk.slice(-4)}`;
}

export default function WalletButton() {
  const { connected, publicKey, disconnect, wallet } = useWallet();
  const { setVisible } = useWalletModal();
  const { connection } = useConnection();

  const [balance, setBalance]     = useState<number | null>(null);
  const [menuOpen, setMenuOpen]   = useState(false);
  const [copying, setCopying]     = useState(false);
  const menuRef                   = useRef<HTMLDivElement>(null);

  // Fetch SOL balance when connected
  useEffect(() => {
    if (!publicKey) { setBalance(null); return; }
    let cancelled = false;
    connection.getBalance(publicKey).then((lamports) => {
      if (!cancelled) setBalance(lamports / LAMPORTS_PER_SOL);
    });
    // Refresh every 30 s
    const id = setInterval(() => {
      connection.getBalance(publicKey).then((lamports) => {
        if (!cancelled) setBalance(lamports / LAMPORTS_PER_SOL);
      });
    }, 30_000);
    return () => { cancelled = true; clearInterval(id); };
  }, [publicKey, connection]);

  // Close menu on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const copyAddress = useCallback(async () => {
    if (!publicKey) return;
    await navigator.clipboard.writeText(publicKey.toBase58());
    setCopying(true);
    setTimeout(() => setCopying(false), 1500);
  }, [publicKey]);

  const openExplorer = useCallback(() => {
    if (!publicKey) return;
    window.open(
      `https://explorer.solana.com/address/${publicKey.toBase58()}?cluster=devnet`,
      "_blank"
    );
  }, [publicKey]);

  // ── Not connected ────────────────────────────────────────────────────────────
  if (!connected || !publicKey) {
    return (
      <button
        onClick={() => setVisible(true)}
        style={{
          borderRadius: 10,
          padding: "7px 15px",
          color: "#f1f5f9",
          cursor: "pointer",
          fontSize: 13,
          fontWeight: 600,
          display: "flex",
          alignItems: "center",
          gap: 7,
          fontFamily: "Inter, sans-serif",
          transition: "all .2s",
          background: "transparent",
          border: "1px solid rgba(124,58,237,.5)",
        }}
      >
        <ILock s={13} c="#a78bfa" />
        Connect Wallet
      </button>
    );
  }

  const addr  = publicKey.toBase58();
  const short = truncate(addr);
  const sol   = balance !== null ? balance.toFixed(2) : "…";

  // ── Connected ────────────────────────────────────────────────────────────────
  return (
    <div ref={menuRef} style={{ position: "relative" }}>
      <button
        onClick={() => setMenuOpen((o) => !o)}
        style={{
          borderRadius: 10,
          padding: "7px 15px",
          color: "#f1f5f9",
          cursor: "pointer",
          fontSize: 13,
          fontWeight: 600,
          display: "flex",
          alignItems: "center",
          gap: 7,
          fontFamily: "Inter, sans-serif",
          transition: "all .2s",
          background: "rgba(124,58,237,.14)",
          border: "1px solid rgba(124,58,237,.45)",
        }}
      >
        {/* Wallet icon (from detected adapter) */}
        {wallet?.adapter.icon && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={wallet.adapter.icon} alt={wallet.adapter.name} width={16} height={16} style={{ borderRadius: 4 }} />
        )}
        <div style={{ width: 7, height: 7, borderRadius: "50%", background: "#10B981" }} className="pdot" />
        <span style={{ fontFamily: "JetBrains Mono, monospace", fontSize: 11.5 }}>{short}</span>
        <span style={{ color: "#94a3b8", fontSize: 11 }}>{sol} SOL</span>
        {/* Chevron */}
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" style={{ transform: menuOpen ? "rotate(180deg)" : "none", transition: "transform .2s" }}>
          <path d="M2 3.5l3 3 3-3" stroke="#64748b" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {/* Dropdown menu */}
      {menuOpen && (
        <div
          className="fu"
          style={{
            position: "absolute",
            top: "calc(100% + 8px)",
            right: 0,
            minWidth: 220,
            borderRadius: 14,
            padding: 6,
            zIndex: 200,
            background: "rgba(10,14,26,.97)",
            backdropFilter: "blur(32px)",
            WebkitBackdropFilter: "blur(32px)",
            border: "1px solid rgba(255,255,255,.1)",
            boxShadow: "0 24px 48px rgba(0,0,0,.85)",
            animationDuration: ".18s",
          }}
        >
          {/* Address row */}
          <div style={{ padding: "10px 12px 8px", borderBottom: "1px solid rgba(255,255,255,.06)" }}>
            <div style={{ fontSize: 10, color: "#475569", fontWeight: 600, letterSpacing: ".08em", textTransform: "uppercase", marginBottom: 4 }}>
              {wallet?.adapter.name ?? "Wallet"}
            </div>
            <div style={{ fontFamily: "JetBrains Mono, monospace", fontSize: 11.5, color: "#94a3b8", wordBreak: "break-all" }}>
              {addr}
            </div>
          </div>

          {/* Balance row */}
          <div style={{ padding: "8px 12px", borderBottom: "1px solid rgba(255,255,255,.06)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 12, color: "#64748b" }}>Balance</span>
            <span style={{ fontFamily: "JetBrains Mono, monospace", fontSize: 12, color: "#f1f5f9", fontWeight: 600 }}>{sol} SOL</span>
          </div>

          {/* Actions */}
          {[
            { label: copying ? "Copied!" : "Copy address", icon: "⧉", action: copyAddress },
            { label: "View on Explorer", icon: "↗", action: openExplorer },
          ].map((item) => (
            <button
              key={item.label}
              onClick={() => { item.action(); if (item.label !== "Copy address") setMenuOpen(false); }}
              className="trow"
              style={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "9px 12px",
                borderRadius: 8,
                cursor: "pointer",
                background: "none",
                border: "none",
                color: "#94a3b8",
                fontSize: 13,
                fontFamily: "Inter, sans-serif",
                textAlign: "left",
                transition: "background .15s",
              }}
            >
              <span style={{ fontSize: 14, width: 18, textAlign: "center" }}>{item.icon}</span>
              {item.label}
            </button>
          ))}

          {/* Disconnect */}
          <button
            onClick={() => { disconnect(); setMenuOpen(false); }}
            className="trow"
            style={{
              width: "100%",
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding: "9px 12px",
              borderRadius: 8,
              cursor: "pointer",
              background: "none",
              border: "none",
              color: "#ef4444",
              fontSize: 13,
              fontFamily: "Inter, sans-serif",
              textAlign: "left",
              marginTop: 2,
              borderTop: "1px solid rgba(239,68,68,.12)",
              transition: "background .15s",
            }}
          >
            <span style={{ fontSize: 14, width: 18, textAlign: "center" }}>⏻</span>
            Disconnect
          </button>
        </div>
      )}
    </div>
  );
}
