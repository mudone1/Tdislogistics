import { describe, expect, it } from "vitest";
import {
  DateRangeError,
  bucketStarts,
  lagosDateString,
  resolveRange,
} from "./range";
import {
  busiest,
  connectionUptime,
  customerInsights,
  isUnusualGroupActivity,
  pctChange,
  summarise,
  type CustomerRow,
} from "./compute";
import { toCsv } from "./csv";
import { decryptPii } from "../pii";
import { createCipheriv, randomBytes } from "node:crypto";

// 10 Dec 2026, 00:30 Lagos = 9 Dec 23:30 UTC
const NOW = new Date("2026-12-09T23:30:00Z");

describe("resolveRange (Africa/Lagos)", () => {
  it("today starts at Lagos midnight, which is 23:00 UTC the day before", () => {
    const r = resolveRange("today", { now: NOW });
    expect(r.from.toISOString()).toBe("2026-12-09T23:00:00.000Z");
    expect(r.to.toISOString()).toBe("2026-12-10T23:00:00.000Z");
    expect(r.fromDate).toBe("2026-12-10");
    expect(r.bucket).toBe("hour");
    expect(r.prevFrom.toISOString()).toBe("2026-12-08T23:00:00.000Z");
  });

  it("last 7 days includes today and buckets by day", () => {
    const r = resolveRange("last7", { now: NOW });
    expect(r.fromDate).toBe("2026-12-04");
    expect(r.toDate).toBe("2026-12-10");
    expect(bucketStarts(r)).toHaveLength(7);
  });

  it("this month compares with the same number of days last month", () => {
    const r = resolveRange("thisMonth", { now: NOW });
    expect(r.fromDate).toBe("2026-12-01");
    expect(lagosDateString(r.prevFrom)).toBe("2026-11-01");
    expect(r.prevTo.getTime() - r.prevFrom.getTime()).toBe(
      r.to.getTime() - r.from.getTime(),
    );
  });

  it("previous month crosses the year boundary", () => {
    const r = resolveRange("prevMonth", {
      now: new Date("2027-01-15T12:00:00Z"),
    });
    expect(r.fromDate).toBe("2026-12-01");
    expect(r.toDate).toBe("2026-12-31");
    expect(lagosDateString(r.prevFrom)).toBe("2026-11-01");
  });

  it("custom ranges are inclusive of the end day and validated", () => {
    const r = resolveRange("custom", {
      from: "2026-11-01",
      to: "2026-11-30",
      now: NOW,
    });
    expect(bucketStarts(r)).toHaveLength(30);
    expect(() =>
      resolveRange("custom", { from: "2026-11-30", to: "2026-11-01" }),
    ).toThrow(DateRangeError);
    expect(() =>
      resolveRange("custom", { from: "2026-02-31", to: "2026-03-01" }),
    ).toThrow(DateRangeError);
    expect(() =>
      resolveRange("custom", { from: "2024-01-01", to: "2026-01-01" }),
    ).toThrow(DateRangeError);
    expect(() => resolveRange("bogus")).toThrow(DateRangeError);
  });

  it("long custom ranges bucket by month on Lagos month starts", () => {
    const r = resolveRange("custom", { from: "2026-01-15", to: "2026-12-10" });
    const b = bucketStarts(r);
    expect(r.bucket).toBe("month");
    expect(b[0].toISOString()).toBe("2025-12-31T23:00:00.000Z");
    expect(b).toHaveLength(12);
  });
});

describe("summarise", () => {
  it("counts each outcome once and separates personal and group", () => {
    const s = summarise([
      {
        direction: "IN",
        conversationKind: "PERSONAL",
        outcome: "ANSWERED",
        contentType: "TEXT",
        n: 5,
      },
      {
        direction: "IN",
        conversationKind: "GROUP",
        outcome: "IGNORED",
        contentType: "TEXT",
        n: 20,
      },
      {
        direction: "IN",
        conversationKind: "PERSONAL",
        outcome: "RECEIVED",
        contentType: "IMAGE",
        n: 2,
      },
      {
        direction: "IN",
        conversationKind: "PERSONAL",
        outcome: "FAILED",
        contentType: "TEXT",
        n: 1,
      },
      {
        direction: "IN",
        conversationKind: "PERSONAL",
        outcome: "DEFERRED",
        contentType: "TEXT",
        n: 3,
      },
      {
        direction: "OUT",
        conversationKind: "PERSONAL",
        outcome: "READ",
        contentType: "TEXT",
        n: 4,
      },
      {
        direction: "OUT",
        conversationKind: "GROUP",
        outcome: "DELIVERED",
        contentType: "TEXT",
        n: 1,
      },
      {
        direction: "OUT",
        conversationKind: "PERSONAL",
        outcome: "FAILED",
        contentType: "TEXT",
        n: 2,
      },
    ]);
    expect(s.received).toBe(31);
    expect(s.sent).toBe(5);
    expect(s.delivered).toBe(5);
    expect(s.read).toBe(4);
    expect(s.failedSends).toBe(2);
    expect(s.answered).toBe(5);
    expect(s.unanswered).toBe(3);
    expect(s.ignored).toBe(20);
    expect(s.deferred).toBe(3);
    expect(s.groupReceived).toBe(20);
    expect(s.groupResponses).toBe(1);
    expect(s.imagesReceived).toBe(2);
  });

  it("pctChange has no percentage when there is nothing to compare", () => {
    expect(pctChange(10, 0)).toBeNull();
    expect(pctChange(0, 0)).toBe(0);
    expect(pctChange(15, 10)).toBe(50);
    expect(pctChange(5, 10)).toBe(-50);
  });

  it("busiest returns nothing for an empty period", () => {
    expect(busiest([])).toEqual({
      day: null,
      dayCount: 0,
      hour: null,
      hourCount: 0,
    });
    expect(
      busiest([
        { dow: 1, hour: 9, n: 3 },
        { dow: 1, hour: 14, n: 5 },
        { dow: 3, hour: 9, n: 4 },
      ]),
    ).toMatchObject({ day: "Monday", hour: 9, hourCount: 7 });
  });
});

describe("connectionUptime", () => {
  const from = new Date("2026-12-10T00:00:00Z");
  const to = new Date("2026-12-10T10:00:00Z");
  const at = (h: number) => new Date(from.getTime() + h * 3600_000);

  it("uses the state before the range and each open/close", () => {
    const u = connectionUptime(
      { type: "CONNECTION_OPEN", at: at(-5) },
      [
        { type: "CONNECTION_CLOSE", at: at(2) },
        { type: "CONNECTION_OPEN", at: at(3) },
      ],
      from,
      to,
      to,
      at(10),
    );
    expect(u.pct).toBe(90);
  });

  it("a process restart counts as disconnected until reconnect", () => {
    const u = connectionUptime(
      { type: "CONNECTION_OPEN", at: at(-1) },
      [
        { type: "SERVICE_STARTED", at: at(5) },
        { type: "CONNECTION_OPEN", at: at(6) },
      ],
      from,
      to,
      to,
      at(10),
    );
    expect(u.pct).toBe(90);
  });

  it("a stale heartbeat ends the open stretch (process died silently)", () => {
    const u = connectionUptime(
      { type: "CONNECTION_OPEN", at: at(-1) },
      [],
      from,
      to,
      to,
      at(4),
    );
    // open until heartbeat + 3 minutes
    expect(u.openMs).toBe(4 * 3600_000 + 3 * 60_000);
  });

  it("only counts time up to now for today", () => {
    const u = connectionUptime(
      { type: "CONNECTION_OPEN", at: at(-1) },
      [],
      from,
      to,
      at(5),
      at(5),
    );
    expect(u.totalMs).toBe(5 * 3600_000);
    expect(u.pct).toBe(100);
  });

  it("no events at all means unknown, not 0%", () => {
    expect(connectionUptime(null, [], from, to, to, null).pct).toBeNull();
  });
});

describe("customer insights", () => {
  const row = (o: Partial<CustomerRow>): CustomerRow => ({
    jid: "x",
    participantId: "p",
    displayName: null,
    phoneMasked: null,
    messages: 0,
    responses: 0,
    chats: 1,
    activeDays: 1,
    personalMessages: 0,
    groupMessages: 0,
    firstInRange: "2026-12-01T00:00:00Z",
    lastInRange: "2026-12-01T00:00:00Z",
    firstSeenAt: "2026-01-01T00:00:00Z",
    lastSeenAt: null,
    flightSearchResponses: 0,
    bookingResponses: 0,
    documentResponses: 0,
    bookingsRequested: 0,
    bookingsSucceeded: 0,
    ...o,
  });

  it("separates engagement from business value", () => {
    const i = customerInsights(
      [
        row({ jid: "a", messages: 40 }),
        row({ jid: "b", messages: 30, bookingsSucceeded: 1 }),
        row({
          jid: "c",
          messages: 3,
          firstSeenAt: "2026-12-05T00:00:00Z",
          flightSearchResponses: 6,
        }),
      ],
      new Date("2026-12-01T00:00:00Z"),
    );
    expect(i.newCustomers).toBe(1);
    expect(i.returningCustomers).toBe(2);
    expect(i.frequentNoBooking.map((r) => r.jid)).toEqual(["a"]);
    expect(i.frequentQuotes.map((r) => r.jid)).toEqual(["c"]);
  });

  it("unusual group activity needs real volume and a big jump", () => {
    expect(isUnusualGroupActivity(25, 5)).toBe(true);
    expect(isUnusualGroupActivity(10, 1)).toBe(false);
    expect(isUnusualGroupActivity(40, 20)).toBe(false);
  });
});

describe("csv and pii", () => {
  it("escapes quotes and neutralises spreadsheet formulas", () => {
    expect(toCsv(["a", "b"], [['=HYPERLINK("x")', 'He said "hi", ok']])).toBe(
      'a,b\r\n"\'=HYPERLINK(""x"")","He said ""hi"", ok"\r\n',
    );
    expect(toCsv(["n"], [[-5]])).toBe("n\r\n-5\r\n");
  });

  it("decrypts what whatsapp-service encrypts, and rejects a wrong key", () => {
    const key = randomBytes(32);
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", key, iv);
    const ct = Buffer.concat([c.update("2348012345678", "utf8"), c.final()]);
    const enc = [
      "v1",
      iv.toString("base64"),
      c.getAuthTag().toString("base64"),
      ct.toString("base64"),
    ].join(":");
    expect(decryptPii(enc, key.toString("base64"))).toBe("2348012345678");
    expect(decryptPii(enc, randomBytes(32).toString("base64"))).toBeNull();
    expect(decryptPii(enc, undefined)).toBeNull();
  });
});
