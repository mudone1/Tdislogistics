"use client";

import { createContext, useContext, useSyncExternalStore } from "react";
import type { AuctionEvent, Lot } from "@/modules/auction/engine";

// One set of pages, two sources: live.ts (the real auction) and demoStore.ts.

export type Settings = { early: boolean; minute: boolean; final: boolean; outbid: boolean; sound: boolean };
export type Snapshot = {
  status: "loading" | "ready" | "signedOut";
  now: number;
  lots: Lot[];
  settings: Settings;
  /** False while the live feed can't be reached: prices on screen may be old. */
  online: boolean;
  me?: string;
};

export type AuctionStore = {
  base: string;
  live: boolean;
  subscribe: (listener: () => void) => () => void;
  current: () => Snapshot;
  onEvent: (listener: (e: AuctionEvent) => void) => () => void;
  /** Null when placed, or why it wasn't. */
  bid: (id: string, amount: number) => Promise<string | null>;
  watch: (id: string) => void;
  markSeen: (id: string) => void;
  settings: (change: Partial<Settings>) => void;
  hurry?: (id: string) => void;
  restart?: () => void;
};

export const DEFAULT_SETTINGS: Settings = { early: true, minute: true, final: true, outbid: true, sound: true };
export const EMPTY: Snapshot = { status: "loading", now: 0, lots: [], settings: DEFAULT_SETTINGS, online: true };

export const StoreContext = createContext<AuctionStore | null>(null);

export function useStore(): AuctionStore {
  const store = useContext(StoreContext);
  if (!store) throw new Error("No auction store");
  return store;
}

export const useSnapshot = (store: AuctionStore) => useSyncExternalStore(store.subscribe, store.current, () => EMPTY);
