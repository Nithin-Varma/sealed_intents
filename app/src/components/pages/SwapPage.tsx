"use client";

import SwapCard from "@/components/SwapCard";

interface SwapPageProps {
  connected: boolean;
  setPage: (p: string) => void;
}

export default function SwapPage({ connected, setPage }: SwapPageProps) {
  return (
    <div style={{ minHeight: "calc(100vh - 56px)", padding: "0 24px 70px" }}>
      <SwapCard connected={connected} setPage={setPage} />
    </div>
  );
}
