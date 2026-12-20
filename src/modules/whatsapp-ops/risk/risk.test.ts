import { describe, expect, it } from "vitest";
import { buildBaseline, quantile, type HourCount } from "./baseline";
import { evaluate, feedbackIn, overall, type Indicator, type RiskInput, type RiskMessage } from "./detectors";
import { planAlerts, suspendScope, type AlertRow } from "./alerts";

const NOW = new Date("2026-12-20T09:30:00Z"); // 10:30 in Lagos
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000);
const learned = (out: number, inn = 20) => buildBaseline(Array.from({ length: 24 * 20 }, (_, i): HourCount => ({ hour: new Date(Date.parse("2026-12-20T09:00:00Z") - (i + 1) * 3600_000).toISOString(), in: inn, out })), NOW);
const msg = (over: Partial<RiskMessage> = {}): RiskMessage => ({ chatJid: "a", direction: "OUT", outcome: "SENT", workflow: "BOOKING", textHash: null, inReplyToId: null, occurredAt: ago(5), ...over });
const input = (over: Partial<RiskInput> = {}): RiskInput => ({
  now: NOW, messages: [], lastInbound: new Map([["a", ago(1)]]), optedOut: new Map(), events: [], complaints24h: 0, optOuts24h: 0, inboundLast2h: 10, connected: true, baseline: learned(10), ...over,
});
const level = (i: RiskInput, key: string) => evaluate(i).find((x) => x.key === key)!.severity;
const many = (n: number, f: (i: number) => Partial<RiskMessage> = () => ({})) => Array.from({ length: n }, (_, i) => msg(f(i)));

describe("baseline", () => {
  it("learns the usual and ignores excluded and unfinished hours", () => {
    const b = learned(10);
    expect(b.learning).toBe(false);
    expect(b.hours[10]).toMatchObject({ outMedian: 10, outP95: 10 });
    const rows = [{ hour: "2026-12-20T08:00:00.000Z", in: 0, out: 500 }, { hour: "2026-12-20T07:00:00.000Z", in: 0, out: 4 }, { hour: "2026-12-20T09:00:00.000Z", in: 0, out: 900 }];
    const c = buildBaseline(rows, NOW, new Set(["2026-12-20T08:00:00.000Z"]));
    expect(c.learning).toBe(true);
    expect(Math.max(...c.hours.map((h) => h.outP95))).toBe(4);
  });
  it("copes with no history", () => expect(buildBaseline([], NOW).days).toBe(0));
  it("quantile", () => expect([quantile([], 0.5), quantile([1, 3], 0.5), quantile([1, 2, 3], 1)]).toEqual([0, 2, 3]));
});

describe("checks", () => {
  it("a quiet, healthy number is normal everywhere", () => expect(overall(evaluate(input({ messages: many(5) })))).toBeNull());
  it("the same reply: normal when people asked as often, an alert when not", () => {
    const same = many(4, (i) => ({ textHash: "x", occurredAt: ago(5 - i) }));
    expect(level(input({ messages: same }), "REPEATED_REPLY")).toBe("HIGH");
    const asked = many(4, (i) => ({ direction: "IN", outcome: "ANSWERED", occurredAt: ago(6 - i) }));
    expect(level(input({ messages: [...asked, ...same] }), "REPEATED_REPLY")).toBeNull();
  });
  it("a spike against what is usual", () => {
    expect(level(input({ messages: many(40) }), "SPIKE")).toBeNull();
    expect(level(input({ messages: many(41) }), "SPIKE")).toBe("MEDIUM");
    expect(level(input({ messages: many(81) }), "SPIKE")).toBe("HIGH");
    expect(level(input({ messages: many(121) }), "SPIKE")).toBe("CRITICAL");
  });
  it("writing first", () => {
    expect(level(input({ messages: many(31), lastInbound: new Map() }), "UNSOLICITED")).toBe("HIGH");
    expect(level(input({ messages: many(31) }), "UNSOLICITED")).toBeNull();
  });
  it("failed sends need more than a couple", () => {
    expect(level(input({ messages: many(2, () => ({ outcome: "FAILED" })) }), "FAILED_SENDS")).toBeNull();
    expect(level(input({ messages: many(4, () => ({ outcome: "FAILED" })) }), "FAILED_SENDS")).toBe("HIGH");
  });
  it("logged out until it connects again; a normal restart is no drop", () => {
    const close = { type: "CONNECTION_CLOSE", waMessageId: null, detail: { statusCode: 401, loggedOut: true }, occurredAt: ago(10) };
    expect(level(input({ events: [close] }), "LOGGED_OUT")).toBe("CRITICAL");
    expect(level(input({ events: [close, { type: "CONNECTION_OPEN", waMessageId: null, detail: null, occurredAt: ago(2) }] }), "LOGGED_OUT")).toBeNull();
    const restart = Array.from({ length: 6 }, () => ({ ...close, detail: { statusCode: 515 } }));
    expect(level(input({ events: restart }), "DISCONNECTS")).toBeNull();
  });
  it("after STOP: the answer to it is fine, writing later isn't, unless they wrote again", () => {
    const optedOut = new Map([["a", ago(30)]]);
    const stopOnly = new Map([["a", ago(30)]]);
    expect(level(input({ optedOut, optOuts24h: 1, lastInbound: stopOnly, messages: [msg({ occurredAt: ago(29) })] }), "OPT_OUT")).toBe("LOW");
    expect(level(input({ optedOut, optOuts24h: 1, lastInbound: stopOnly, messages: [msg()] }), "OPT_OUT")).toBe("CRITICAL");
    expect(level(input({ optedOut, optOuts24h: 1, lastInbound: new Map([["a", ago(6)]]), messages: [msg()] }), "OPT_OUT")).toBe("LOW");
  });
  it("gone quiet only when it is usually busy", () => {
    expect(level(input({ inboundLast2h: 0 }), "GONE_QUIET")).toBe("HIGH");
    expect(level(input({ inboundLast2h: 0, baseline: learned(1, 2) }), "GONE_QUIET")).toBeNull();
  });
  it("messages opened on the second try don't count", () => {
    const lost = ["1", "2", "3"].map((id) => ({ type: "MESSAGE_UNOPENED", waMessageId: id, detail: null, occurredAt: ago(20) }));
    expect(level(input({ events: lost }), "UNOPENED")).toBe("MEDIUM");
    expect(level(input({ events: [...lost, { ...lost[0], type: "MESSAGE_RECOVERED" }] }), "UNOPENED")).toBeNull();
  });
});

describe("STOP and complaints", () => {
  it("reads plain requests to stop, in private chats only", () => {
    for (const t of ["STOP", "stop.", "please stop", "Unsubscribe", "Don’t message me again"]) expect(feedbackIn(t, false)).toBe("OPT_OUT");
    expect(feedbackIn("stop", true)).toBeNull();
  });
  it("leaves bot commands and travel talk alone", () => {
    for (const t of ["stop mb 2", "stop mb", "one stop flight", "B LOS ABV", "stop over in Doha", "who is this passenger?"]) expect(feedbackIn(t, false)).toBeNull();
  });
  it("complaints", () => {
    expect(feedbackIn("this is spam", true)).toBe("COMPLAINT");
    expect(feedbackIn("who is this?", false)).toBe("COMPLAINT");
  });
});

describe("alerts", () => {
  const ind = (over: Partial<Indicator> = {}): Indicator => ({ key: "REPEATED_REPLY", label: "", checks: "", severity: "HIGH", value: "", observed: [], inferred: null, action: null, workflow: "BOOKING", ...over });
  const row = (over: Partial<AlertRow> = {}): AlertRow => ({ id: "1", detector: "REPEATED_REPLY", severity: "HIGH", status: "OPEN", workflow: "BOOKING", openedAt: ago(20), lastSeenAt: ago(1), resolvedAt: null, resolvedBy: null, suspendedScope: null, ...over });
  it("opens once, updates, and closes after 30 normal minutes", () => {
    expect(planAlerts([], [ind()], NOW).open).toHaveLength(1);
    expect(planAlerts([row()], [ind({ severity: "CRITICAL" })], NOW)).toMatchObject({ open: [], update: [{ id: "1", worse: true }] });
    expect(planAlerts([row()], [ind({ severity: null })], NOW).resolve).toEqual([]);
    expect(planAlerts([row({ lastSeenAt: ago(31) })], [ind({ severity: null })], NOW).resolve).toEqual(["1"]);
  });
  it("closed by hand stays quiet for an hour unless worse; closed by itself can open again", () => {
    const closed = row({ status: "RESOLVED", resolvedBy: "u", resolvedAt: ago(10) });
    expect(planAlerts([closed], [ind()], NOW).open).toHaveLength(0);
    expect(planAlerts([closed], [ind({ severity: "CRITICAL" })], NOW).open).toHaveLength(1);
    expect(planAlerts([{ ...closed, resolvedBy: null }], [ind()], NOW).open).toHaveLength(1);
  });
  it("automatic protection: critical, or high for 15 minutes, once, only that job", () => {
    expect(suspendScope(row(), ind(), NOW)).toBe("BOOKING");
    expect(suspendScope(row({ openedAt: ago(5) }), ind(), NOW)).toBeNull();
    expect(suspendScope(row({ openedAt: ago(5) }), ind({ severity: "CRITICAL" }), NOW)).toBe("BOOKING");
    expect(suspendScope(row({ suspendedScope: "BOOKING" }), ind({ severity: "CRITICAL" }), NOW)).toBeNull();
    expect(suspendScope(row(), ind({ key: "DISCONNECTS", severity: "CRITICAL" }), NOW)).toBeNull();
    expect(suspendScope(row(), ind({ key: "SPIKE", severity: "CRITICAL", workflow: null }), NOW)).toBe("GLOBAL");
  });
});
