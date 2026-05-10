"use client";

import { useRouter, usePathname } from "next/navigation";
import { useWallet } from "@solana/wallet-adapter-react";
import Nav from "./Nav";
import HomePage from "./pages/HomePage";
import SwapPage from "./pages/SwapPage";
import MyIntentsPage from "./pages/MyIntentsPage";
import PrivacyPage from "./pages/PrivacyPage";
// AuctionPage hidden from nav until we have a rate-limit-safe RPC
// import AuctionPage from "./pages/AuctionPage";

const PATH_TO_PAGE: Record<string, string> = {
  "/":            "home",
  "/swap":        "swap",
  "/my-intents":  "intents",
  "/privacy":     "privacy",
};

const PAGE_TO_PATH: Record<string, string> = {
  home:    "/",
  swap:    "/swap",
  intents: "/my-intents",
  privacy: "/privacy",
};

export default function AppShell() {
  const router    = useRouter();
  const pathname  = usePathname();
  const { connected } = useWallet();

  const page = PATH_TO_PAGE[pathname] ?? "home";

  const setPage = (p: string) => {
    const path = PAGE_TO_PATH[p] ?? "/";
    router.push(path);
  };

  const renderPage = () => {
    switch (page) {
      case "swap":    return <SwapPage connected={connected} setPage={setPage} />;
      case "intents": return <MyIntentsPage />;
      case "privacy": return <PrivacyPage />;
      default:        return <HomePage setPage={setPage} connected={connected} />;
    }
  };

  return (
    <>
      <Nav page={page} setPage={setPage} />
      <div key={page} className="fi" style={{ animationDuration: ".3s", paddingTop: 58 }}>
        {renderPage()}
      </div>
    </>
  );
}
