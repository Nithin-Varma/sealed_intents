"use client";

import SwapCard from "@/components/SwapCard";

interface SwapPageProps {
  connected: boolean;
  setPage: (p: string) => void;
}

export default function SwapPage({ connected, setPage }: SwapPageProps) {
  return (
    <div className="dot-grid" style={{ minHeight: "calc(100vh - 58px)", padding: "44px 28px 70px" }}>
      <div style={{ maxWidth: 1160, margin: "0 auto", display: "flex", gap: 28, justifyContent: "center", alignItems: "flex-start", flexWrap: "wrap" }}>
        <SwapCard connected={connected} setPage={setPage} />

        {/* Live Activity feed — commented out, uses hardcoded mock data.
            Re-enable once fetchAllIntents is wired up with a non-rate-limited RPC.
        <LiveActivityFeed />
        */}
      </div>
    </div>
  );
}
