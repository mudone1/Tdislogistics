"use client";

import { useEffect } from "react";
import AuctionApp from "./AuctionApp";
import Join from "./Join";
import { registerWorker } from "./alerts";
import { liveStore } from "./live";
import { StoreContext, useSnapshot } from "./store";

export default function LiveAuction() {
  const { status } = useSnapshot(liveStore);
  useEffect(registerWorker, []);
  if (status === "signedOut") return <Join />;
  return <StoreContext.Provider value={liveStore}><AuctionApp /></StoreContext.Provider>;
}
