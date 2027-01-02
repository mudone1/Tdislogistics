"use client";

import AuctionApp from "./AuctionApp";
import { demoStore } from "./demoStore";
import { StoreContext } from "./store";

export default function DemoAuction() {
  return <StoreContext.Provider value={demoStore}><AuctionApp /></StoreContext.Provider>;
}
