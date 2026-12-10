// Pure analytics calculations (no database) — unit-tested in compute.test.ts.

export const SENT_OUTCOMES = ["SENT", "DELIVERED", "READ"] as const;

// ─── Message summary from grouped counts ───
export interface CountRow {
  direction: string;
  conversationKind: string;
  outcome: string;
  contentType: string;
  n: number;
}

export interface MessageSummary {
  received: number;
  sent: number; // automated messages that left (SENT/DELIVERED/READ)
  delivered: number; // where receipts are available (DELIVERED or READ)
  read: number;
  failedSends: number;
  answered: number; // incoming messages with at least one successful reply
  unanswered: number; // eligible incoming messages with no reply (RECEIVED or FAILED)
  ignored: number; // intentionally not answered (no @mention, unsupported, silent workflows)
  deferred: number; // kept while paused
  processingFailed: number; // the bot tried and failed
  personalReceived: number;
  groupReceived: number;
  personalResponses: number;
  groupResponses: number;
  imagesReceived: number;
  documentsReceived: number;
}

export function summarise(rows: CountRow[]): MessageSummary {
  const sum = (f: (r: CountRow) => boolean) =>
    rows.filter(f).reduce((s, r) => s + r.n, 0);
  const IN = (r: CountRow) => r.direction === "IN";
  const sentOut = (r: CountRow) =>
    r.direction === "OUT" &&
    (SENT_OUTCOMES as readonly string[]).includes(r.outcome);
  return {
    received: sum(IN),
    sent: sum(sentOut),
    delivered: sum(
      (r) =>
        r.direction === "OUT" &&
        (r.outcome === "DELIVERED" || r.outcome === "READ"),
    ),
    read: sum((r) => r.direction === "OUT" && r.outcome === "READ"),
    failedSends: sum((r) => r.direction === "OUT" && r.outcome === "FAILED"),
    answered: sum((r) => IN(r) && r.outcome === "ANSWERED"),
    unanswered: sum(
      (r) => IN(r) && (r.outcome === "RECEIVED" || r.outcome === "FAILED"),
    ),
    ignored: sum(
      (r) => IN(r) && (r.outcome === "IGNORED" || r.outcome === "FILTERED"),
    ),
    deferred: sum((r) => IN(r) && r.outcome === "DEFERRED"),
    processingFailed: sum((r) => IN(r) && r.outcome === "FAILED"),
    personalReceived: sum((r) => IN(r) && r.conversationKind === "PERSONAL"),
    groupReceived: sum((r) => IN(r) && r.conversationKind === "GROUP"),
    personalResponses: sum(
      (r) => sentOut(r) && r.conversationKind === "PERSONAL",
    ),
    groupResponses: sum((r) => sentOut(r) && r.conversationKind === "GROUP"),
    imagesReceived: sum((r) => IN(r) && r.contentType === "IMAGE"),
    documentsReceived: sum((r) => IN(r) && r.contentType === "DOCUMENT"),
  };
}

// Percentage change; null when there's nothing to compare against.
export function pctChange(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

// ─── Busiest day / hour ───
const DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

export function busiest(rows: { dow: number; hour: number; n: number }[]): {
  day: string | null;
  dayCount: number;
  hour: number | null;
  hourCount: number;
} {
  const byDay = new Array(7).fill(0);
  const byHour = new Array(24).fill(0);
  for (const r of rows) {
    byDay[r.dow] += r.n;
    byHour[r.hour] += r.n;
  }
  const dayIdx = byDay.reduce((best, v, i) => (v > byDay[best] ? i : best), 0);
  const hourIdx = byHour.reduce(
    (best, v, i) => (v > byHour[best] ? i : best),
    0,
  );
  return {
    day: byDay[dayIdx] > 0 ? DAYS[dayIdx] : null,
    dayCount: byDay[dayIdx],
    hour: byHour[hourIdx] > 0 ? hourIdx : null,
    hourCount: byHour[hourIdx],
  };
}

// ─── Connection uptime ───
export interface ConnEvent {
  type: string; // CONNECTION_OPEN | CONNECTION_CLOSE | QR_ISSUED | SERVICE_STARTED
  at: Date;
}

// Share of [from, min(to, now)) the WhatsApp connection was open. `before`
// is the last event before the range (sets the starting state). A process
// restart counts as disconnected until the next CONNECTION_OPEN; a stale
// heartbeat (process gone without a close event) ends any open stretch.
export function connectionUptime(
  before: ConnEvent | null,
  events: ConnEvent[],
  from: Date,
  to: Date,
  now: Date,
  lastHeartbeatAt: Date | null,
  heartbeatStaleMs = 3 * 60_000,
): { openMs: number; totalMs: number; pct: number | null } {
  let end = Math.min(to.getTime(), now.getTime());
  if (
    lastHeartbeatAt &&
    now.getTime() - lastHeartbeatAt.getTime() > heartbeatStaleMs
  ) {
    end = Math.min(end, lastHeartbeatAt.getTime() + heartbeatStaleMs);
  }
  const start = from.getTime();
  const totalMs = Math.max(0, Math.min(to.getTime(), now.getTime()) - start);
  if (totalMs === 0) return { openMs: 0, totalMs: 0, pct: null };
  if (!before && events.length === 0) return { openMs: 0, totalMs, pct: null };

  let open = before?.type === "CONNECTION_OPEN";
  let t = start;
  let openMs = 0;
  for (const e of [...events].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const at = Math.min(Math.max(e.at.getTime(), start), end);
    if (open) openMs += Math.max(0, at - t);
    t = Math.max(t, at);
    open = e.type === "CONNECTION_OPEN";
  }
  if (open) openMs += Math.max(0, end - t);
  return { openMs, totalMs, pct: Math.round((openMs / totalMs) * 1000) / 10 };
}

// ─── Customer insights ───
export interface CustomerRow {
  jid: string;
  participantId: string | null;
  displayName: string | null;
  phoneMasked: string | null;
  messages: number;
  responses: number;
  chats: number;
  activeDays: number;
  personalMessages: number;
  groupMessages: number;
  firstInRange: string;
  lastInRange: string;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  flightSearchResponses: number;
  bookingResponses: number;
  documentResponses: number;
  bookingsRequested: number;
  bookingsSucceeded: number;
}

export interface CustomerInsights {
  total: number;
  newCustomers: number;
  returningCustomers: number;
  mostActive: CustomerRow[];
  frequentNoBooking: CustomerRow[];
  frequentQuotes: CustomerRow[];
  frequentDocuments: CustomerRow[];
}

export const INSIGHT_THRESHOLDS = {
  frequentMessages: 10,
  frequentQuotes: 5,
  frequentDocuments: 3,
};

export function customerInsights(
  rows: CustomerRow[],
  rangeFrom: Date,
  top = 5,
): CustomerInsights {
  const isNew = (r: CustomerRow) =>
    !!r.firstSeenAt && new Date(r.firstSeenAt) >= rangeFrom;
  const byMessages = [...rows].sort((a, b) => b.messages - a.messages);
  return {
    total: rows.length,
    newCustomers: rows.filter(isNew).length,
    returningCustomers: rows.filter((r) => !isNew(r)).length,
    mostActive: byMessages.slice(0, top),
    // Engagement is not business value: lots of messages, no successful booking.
    frequentNoBooking: byMessages
      .filter(
        (r) =>
          r.messages >= INSIGHT_THRESHOLDS.frequentMessages &&
          r.bookingsSucceeded === 0,
      )
      .slice(0, top),
    frequentQuotes: [...rows]
      .filter(
        (r) => r.flightSearchResponses >= INSIGHT_THRESHOLDS.frequentQuotes,
      )
      .sort((a, b) => b.flightSearchResponses - a.flightSearchResponses)
      .slice(0, top),
    frequentDocuments: [...rows]
      .filter(
        (r) => r.documentResponses >= INSIGHT_THRESHOLDS.frequentDocuments,
      )
      .sort((a, b) => b.documentResponses - a.documentResponses)
      .slice(0, top),
  };
}

// A group is "unusually active" today when it has a real volume and is well
// above its own recent daily average.
export function isUnusualGroupActivity(
  today: number,
  avgDaily: number,
  minToday = 20,
  factor = 3,
): boolean {
  return today >= minToday && today > factor * Math.max(avgDaily, 1);
}
