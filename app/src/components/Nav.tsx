"use client";

import { useState, useEffect } from "react";
import Logo from "./Logo";
import { ILock } from "./Icons";

interface NavProps {
  page: string;
  setPage: (p: string) => void;
  connected: boolean;
  setConnected: (fn: (c: boolean) => boolean) => void;
}

function NavLink({
  id,
  label,
  current,
  setPage,
}: {
  id: string;
  label: string;
  current: string;
  setPage: (p: string) => void;
}) {
  const active = current === id;
  return (
    <button
      onClick={() => setPage(id)}
      style={{
        background: "none",
        border: "none",
        cursor: "pointer",
        fontSize: 13.5,
        fontWeight: 500,
        color: active ? "#f1f5f9" : "#64748b",
        padding: "6px 0",
        position: "relative",
        transition: "color .2s",
        fontFamily: "Inter, sans-serif",
      }}
    >
      {label}
      {active && (
        <div
          style={{
            position: "absolute",
            bottom: -2,
            left: 0,
            right: 0,
            height: 2,
            background: "linear-gradient(90deg,#7c3aed,#06b6d4)",
            borderRadius: 2,
          }}
        />
      )}
    </button>
  );
}

export default function Nav({ page, setPage, connected, setConnected }: NavProps) {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    window.addEventListener("scroll", onScroll);
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <nav
      className={scrolled ? "nav-b" : ""}
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        width: "100%",
        zIndex: 100,
        transition: "background .3s",
        borderBottom: "1px solid rgba(255,255,255,.04)",
        background: "rgba(8,11,20,.85)",
        backdropFilter: "blur(20px)",
        WebkitBackdropFilter: "blur(20px)",
      }}
    >
      <div
        style={{
          maxWidth: 1180,
          margin: "0 auto",
          padding: "0 28px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          height: 58,
        }}
      >
        <Logo onClick={setPage} />

        <div style={{ display: "flex", gap: 28 }}>
          {[
            { id: "home",    label: "Home" },
            { id: "swap",    label: "Swap" },
            { id: "intents", label: "My Intents" },
            { id: "auction", label: "Live Auction" },
          ].map((item) => (
            <NavLink key={item.id} id={item.id} label={item.label} current={page} setPage={setPage} />
          ))}
        </div>

        <button
          onClick={() => setConnected((c) => !c)}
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
            background: connected ? "rgba(124,58,237,.14)" : "transparent",
            border: `1px solid rgba(124,58,237,${connected ? ".45" : ".5"})`,
          }}
        >
          {connected ? (
            <>
              <div
                style={{ width: 7, height: 7, borderRadius: "50%", background: "#10B981" }}
                className="pdot"
              />
              <span style={{ fontFamily: "JetBrains Mono, monospace", fontSize: 11.5 }}>
                7xKp...3mNq
              </span>
              <span style={{ color: "#94a3b8", fontSize: 11 }}>12.45 SOL</span>
            </>
          ) : (
            <>
              <ILock s={13} c="#a78bfa" />
              Connect Wallet
            </>
          )}
        </button>
      </div>
    </nav>
  );
}
