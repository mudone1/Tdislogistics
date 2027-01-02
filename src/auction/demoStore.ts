"use client";

import { YOU, clockEvents, placeBid, youLead, type AuctionEvent, type Lot } from "@/modules/auction/engine";
import { rivalBid, seedLots } from "./demo";
import { DEFAULT_SETTINGS, EMPTY, type AuctionStore, type Snapshot } from "./store";

const KEY = "tdis-auction-demo-1";

let snap: Snapshot = EMPTY;
let timer: ReturnType<typeof setInterval> | undefined;
let lastRival = 0;
const listeners = new Set<() => void>();
const eventListeners = new Set<(e: AuctionEvent) => void>();

function set(next: Partial<Snapshot>, save = true) {
  snap = { ...snap, ...next };
  if (save) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ lots: snap.lots, settings: snap.settings }));
    } catch {
      // Private mode or full storage: the page still works, it just won't survive a reload.
    }
  }
  listeners.forEach((l) => l());
}

function load() {
  const now = Date.now();
  let lots: Lot[] | undefined;
  let settings = DEFAULT_SETTINGS;
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (saved?.settings) settings = { ...DEFAULT_SETTINGS, ...saved.settings };
    if (Array.isArray(saved?.lots)) lots = saved.lots;
  } catch {
    // Unreadable save: start again.
  }
  // Nothing left to bid on: start a fresh set of sample lots.
  if (!lots || lots.every((l) => l.endsAt <= now)) lots = seedLots(now);
  set({ status: "ready", now, lots, settings });
}

function tick() {
  const before = snap.now;
  const now = Date.now();
  const events = snap.lots.flatMap((l) => clockEvents(l, before, now));
  let lots = snap.lots;
  if (now - lastRival >= 1000) {
    lastRival = now;
    lots = lots.map((l) => {
      const next = rivalBid(l, now);
      if (next !== l && youLead(l)) events.push({ type: "outbid", lot: next, by: next.bids[next.bids.length - 1].who });
      return next;
    });
  }
  const changed = lots.some((l, i) => l !== snap.lots[i]);
  set({ now, lots: changed ? lots : snap.lots }, changed);
  events.forEach((e) => eventListeners.forEach((l) => l(e)));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer) {
    if (snap.status !== "ready") load();
    timer = setInterval(tick, 250);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

const edit = (id: string, change: (l: Lot) => Lot) => set({ lots: snap.lots.map((l) => (l.id === id ? change(l) : l)) });

export const demoStore: AuctionStore = {
  base: "/auction/demo",
  live: false,
  subscribe,
  onEvent(listener) {
    eventListeners.add(listener);
    return () => void eventListeners.delete(listener);
  },
  async bid(id, amount) {
    const lot = snap.lots.find((l) => l.id === id);
    if (!lot) return "That lot isn't here any more.";
    const result = placeBid(lot, YOU, amount, Date.now());
    if (!result.ok) return result.reason;
    edit(id, () => result.lot);
    return null;
  },
  watch: (id) => edit(id, (l) => ({ ...l, watching: !l.watching })),
  markSeen: (id) => edit(id, (l) => ({ ...l, seen: true })),
  settings: (change) => set({ settings: { ...snap.settings, ...change } }),
  /** Demo controls. */
  hurry: (id) => edit(id, (l) => ({ ...l, endsAt: Math.min(l.endsAt, Date.now() + 15_000) })),
  restart: () => set({ lots: seedLots(Date.now()), now: Date.now() }),
  current: () => snap,
};
