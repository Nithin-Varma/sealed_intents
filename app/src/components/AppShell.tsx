"use client";

import { useRouter, usePathname } from "next/navigation";
import { useWallet } from "@solana/wallet-adapter-react";
import Nav from "./Nav";
import HomePage from "./pages/HomePage";
import SwapPage from "./pages/SwapPage";
import MyIntentsPage from "./pages/MyIntentsPage";
import PrivacyPage from "./pages/PrivacyPage";
import AuctionPage from "./pages/AuctionPage";

const PATH_TO_PAGE: Record<string, string> = {
  "/":           "home",
  "/swap":       "swap",
  "/my-intents": "intents",
  "/privacy":    "privacy",
  "/auction":    "auction",
};

const PAGE_TO_PATH: Record<string, string> = {
  home:    "/",
  swap:    "/swap",
  intents: "/my-intents",
  privacy: "/privacy",
  auction: "/auction",
};

export default function AppShell() {
  const router   = useRouter();
  const pathname = usePathname();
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
      // case "auction": return <AuctionPage />;
      default:        return <HomePage setPage={setPage} connected={connected} />;
    }
  };

  return (
    <>
      <Nav />
      <div className="app-main ">
      <div className="bg-aurora" />
        {renderPage()}
      </div>
    </>
  );
}
