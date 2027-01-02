// Auction rules, with no browser or React in them so they can be tested.
// A lot closes at a fixed time (the WhatsApp countdown stickers rely on that):
// whoever holds the highest bid at that moment gets the key.

export const YOU = "You";

export type ArtName = "car" | "ticket" | "suitcase" | "phone" | "headphones" | "watch" | "tv" | "handbag";
export const CATEGORIES = ["Gadgets", "Home", "Fashion", "Vehicles", "Travel", "Other"] as const;
export type Category = (typeof CATEGORIES)[number];

/** The most steps one bid may jump, so a slip can't add a zero. */
export const MAX_RAISES = 20;
export type Bid = { who: string; amount: number; at: number };

export type Lot = {
  id: string;
  number: number;
  title: string;
  summary: string;
  facts: [string, string][];
  category: Category;
  art?: ArtName;
  photo?: string;
  tint: string;
  start: number;
  step: number;
  opensAt: number;
  endsAt: number;
  bids: Bid[]; // oldest first
  watching: boolean;
  /** The closing result has been shown to this person. */
  seen: boolean;
  /** Real lots: `bids` holds only the latest few, so these carry the rest. */
  bidCount?: number;
  joined?: boolean;
  /** Real lots: the server has settled the result. Until then a lot past its time is still being decided. */
  closed?: boolean;
  /** Demo only: the most the sample bidders will pay. */
  rivalCap?: number;
};

export type AlertMark = 300 | 60 | 10; // seconds before closing
export type AuctionEvent =
  | { type: "closing"; lot: Lot; mark: AlertMark; left: number }
  | { type: "outbid"; lot: Lot; by: string }
  | { type: "won"; lot: Lot }
  | { type: "lost"; lot: Lot }
  | { type: "cancelled"; lot: Lot };

export type LotPhase = "upcoming" | "live" | "ended";

export const MARKS: AlertMark[] = [300, 60, 10];

export const phaseOf = (lot: Lot, now: number): LotPhase =>
  lot.closed || (now >= lot.endsAt && lot.closed === undefined) ? "ended" : now < lot.opensAt ? "upcoming" : "live";

export const topBid = (lot: Lot): Bid | undefined => lot.bids[lot.bids.length - 1];
export const priceOf = (lot: Lot) => topBid(lot)?.amount ?? lot.start;
export const minBid = (lot: Lot) => {
  const top = topBid(lot);
  return top ? top.amount + lot.step : lot.start;
};
export const bidsOn = (lot: Lot) => lot.bidCount ?? lot.bids.length;
export const youBid = (lot: Lot) => lot.joined || lot.bids.some((b) => b.who === YOU);
export const youLead = (lot: Lot) => topBid(lot)?.who === YOU;
export const following = (lot: Lot) => lot.watching || youBid(lot);

export type BidResult = { ok: true; lot: Lot } | { ok: false; reason: string };

export function placeBid(lot: Lot, who: string, amount: number, now: number): BidResult {
  const phase = phaseOf(lot, now);
  if (phase === "ended") return { ok: false, reason: "This auction has closed." };
  if (phase === "upcoming") return { ok: false, reason: "Bidding hasn't opened yet." };
  if (topBid(lot)?.who === who) return { ok: false, reason: "You already hold the highest bid." };
  if (!Number.isFinite(amount) || amount < minBid(lot))
    return { ok: false, reason: `Someone bid first. The next bid is ${naira(minBid(lot))}.` };
  return { ok: true, lot: { ...lot, bids: [...lot.bids, { who, amount, at: now }] } };
}

/** What happened to a lot between two clock readings. After a long gap only the latest mark is reported. */
export function clockEvents(lot: Lot, before: number, now: number): AuctionEvent[] {
  if (!following(lot) || before >= lot.endsAt) return [];
  if (now >= lot.endsAt) {
    if (youLead(lot)) return [{ type: "won", lot }];
    return [{ type: "lost", lot }];
  }
  const was = (lot.endsAt - before) / 1000;
  const left = (lot.endsAt - now) / 1000;
  const crossed = MARKS.filter((m) => was > m && left <= m);
  const mark = crossed[crossed.length - 1];
  return mark && now >= lot.opensAt ? [{ type: "closing", lot, mark, left: Math.ceil(left) }] : [];
}

export const naira = (n: number) => "₦" + Math.round(n).toLocaleString("en-US");

export function clockText(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export const leftWords = (s: number) =>
  s > 90 ? `${Math.round(s / 60)} minutes` : s === 1 ? "1 second" : `${s} seconds`;
