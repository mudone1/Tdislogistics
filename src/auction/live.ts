"use client";

import { clockEvents, following, phaseOf, topBid, youLead, type AuctionEvent, type Lot } from "@/modules/auction/engine";
import { DEFAULT_SETTINGS, EMPTY, type AuctionStore, type Settings, type Snapshot } from "./store";

// The real auction. The server decides everything; this asks it for the room
// every second or two, and keeps the clock on the server's time in between.

const SETTINGS_KEY = "tdis-auction-settings";
const SEEN_KEY = "tdis-auction-seen";

const read = <T,>(key: string, fallback: T): T => {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "null") as T) ?? fallback;
  } catch {
    return fallback;
  }
};
const write = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode: it just isn't remembered.
  }
};

let snap: Snapshot = EMPTY;
let ticker: ReturnType<typeof setInterval> | undefined;
let poller: ReturnType<typeof setTimeout> | undefined;
let running = false;
let asking = false;
let failures = 0;
let clock = { offset: 0, trip: Infinity };
const listeners = new Set<() => void>();
const eventListeners = new Set<(e: AuctionEvent) => void>();

const serverNow = () => Date.now() + clock.offset;
function set(next: Partial<Snapshot>) {
  snap = { ...snap, ...next };
  listeners.forEach((l) => l());
}
const emit = (events: AuctionEvent[]) => events.forEach((e) => eventListeners.forEach((l) => l(e)));

/** What changed between two looks at the same lot, for someone following it. */
export function changeEvents(old: Lot, next: Lot): AuctionEvent[] {
  if (old.closed) return [];
  if (next.closed) return following(next) ? [{ type: youLead(next) ? "won" : "lost", lot: next }] : [];
  return youLead(old) && !youLead(next) ? [{ type: "outbid", lot: next, by: topBid(next)?.who ?? "Someone" }] : [];
}

/** Keeps whichever copy of a lot is further on: answers can arrive out of order. */
export const newer = (old: Lot | undefined, next: Lot): Lot =>
  old && ((old.bidCount ?? 0) > (next.bidCount ?? 0) || (old.closed && !next.closed)) ? old : next;

function receive(body: { me: string; now: number; lots: Lot[] }, sentAt: number) {
  // The quickest answer gives the truest clock; let an old best fade slowly.
  const trip = Date.now() - sentAt;
  clock.trip *= 1.02;
  if (trip <= clock.trip) clock = { trip, offset: body.now - (sentAt + trip / 2) };

  const seen = new Set(read<string[]>(SEEN_KEY, []));
  const before = new Map(snap.lots.map((l) => [l.id, l]));
  const lots = body.lots.map((l) => ({ ...newer(before.get(l.id), l), watching: l.watching, seen: seen.has(l.id) }));
  const events = lots.flatMap((l) => (before.has(l.id) ? changeEvents(before.get(l.id)!, l) : []));
  const still = new Set(lots.map((l) => l.id));
  for (const l of snap.lots) if (!still.has(l.id) && !l.closed && following(l)) events.push({ type: "cancelled", lot: l });
  failures = 0;
  set({ status: "ready", me: body.me, lots, now: serverNow(), online: true });
  emit(events);
}

async function ask(path: string, body?: unknown): Promise<string | null> {
  const sentAt = Date.now();
  const res = await fetch(`/api/auction/${path}`, {
    method: body ? "POST" : "GET", cache: "no-store", signal: AbortSignal.timeout(10_000),
    ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) set({ status: "signedOut", lots: [] });
  if (!res.ok) {
    if (res.status >= 500) throw new Error(data.error ?? `Error ${res.status}`);
    return data.error ?? "That didn't work. Try again.";
  }
  if (data.lots) receive(data, sentAt);
  return null;
}

async function poll() {
  clearTimeout(poller);
  if (asking) return;
  asking = true;
  try {
    await ask("state");
  } catch {
    if (++failures >= 2) set({ online: false });
  }
  asking = false;
  if (!running || snap.status === "signedOut") return;
  const soon = snap.lots.some((l) => !l.closed && l.endsAt - serverNow() < 60_000);
  poller = setTimeout(poll, document.hidden ? 15_000 : soon ? 1000 : 2500);
}

function tick() {
  if (snap.status !== "ready") return;
  const before = snap.now;
  const now = Math.max(before, serverNow());
  // Closing and winning come from the server; only the countdown marks are ours.
  const events = snap.lots.filter((l) => phaseOf(l, now) === "live" && now < l.endsAt).flatMap((l) => clockEvents(l, before, now));
  set({ now });
  emit(events);
}

const wake = () => { if (!document.hidden) void poll(); };

export const liveStore: AuctionStore = {
  base: "/auction",
  live: true,
  subscribe(listener) {
    listeners.add(listener);
    if (!running) {
      running = true;
      snap = { ...snap, settings: { ...DEFAULT_SETTINGS, ...read<Partial<Settings>>(SETTINGS_KEY, {}) } };
      ticker = setInterval(tick, 250);
      document.addEventListener("visibilitychange", wake);
      window.addEventListener("online", wake);
      void poll();
    }
    return () => {
      listeners.delete(listener);
      if (listeners.size) return;
      running = false;
      clearInterval(ticker);
      clearTimeout(poller);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    };
  },
  current: () => snap,
  onEvent(listener) {
    eventListeners.add(listener);
    return () => void eventListeners.delete(listener);
  },
  async bid(lotId, amount) {
    try {
      const problem = await ask("bid", { lotId, amount });
      if (problem) void poll();
      return problem;
    } catch {
      void poll();
      // No answer isn't a no: the bid may have gone through.
      return "We couldn't confirm your bid. Check who holds the key before bidding again.";
    }
  },
  watch(id) {
    const lot = snap.lots.find((l) => l.id === id);
    if (!lot) return;
    const on = !lot.watching;
    const show = (watching: boolean) => set({ lots: snap.lots.map((l) => (l.id === id ? { ...l, watching } : l)) });
    show(on);
    ask("watch", { lotId: id, on }).then((problem) => { if (problem) show(!on); }, () => show(!on));
  },
  markSeen(id) {
    write(SEEN_KEY, [...new Set([...read<string[]>(SEEN_KEY, []), id])].slice(-200));
    set({ lots: snap.lots.map((l) => (l.id === id ? { ...l, seen: true } : l)) });
  },
  settings(change) {
    const settings = { ...snap.settings, ...change };
    write(SETTINGS_KEY, settings);
    set({ settings });
  },
};

/** After joining: start asking again. */
export function rejoin() {
  set({ status: "loading" });
  void poll();
}
