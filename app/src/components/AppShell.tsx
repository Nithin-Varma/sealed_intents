"use client";

import { useState } from "react";
import Nav from "./Nav";
import HomePage from "./pages/HomePage";
import SwapPage from "./pages/SwapPage";
import MyIntentsPage from "./pages/MyIntentsPage";
import AuctionPage from "./pages/AuctionPage";

type Page = "home" | "swap" | "intents" | "auction";

export default function AppShell() {
  const [page, setPage]           = useState<Page>("home");
  const [connected, setConnected] = useState(false);

  const setPageSafe = (p: string) => setPage(p as Page);

  const renderPage = () => {
    switch (page) {
      case "home":
        return <HomePage setPage={setPageSafe} connected={connected} />;
      case "swap":
        return <SwapPage connected={connected} setPage={setPageSafe} />;
      case "intents":
        return <MyIntentsPage />;
      case "auction":
        return <AuctionPage />;
      default:
        return <HomePage setPage={setPageSafe} connected={connected} />;
    }
  };

  return (
    <>
      <Nav
        page={page}
        setPage={setPageSafe}
        connected={connected}
        setConnected={setConnected}
      />
      <div key={page} className="fi" style={{ animationDuration: ".3s", paddingTop: 58 }}>
        {renderPage()}
      </div>
    </>
  );
}
