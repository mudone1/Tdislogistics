import { describe, expect, it, vi } from "vitest";
import { RiskMonitor, spikeHours } from "./risk";

// A small in-memory stand-in for the few tables the monitor touches.
function fakeDb(message: () => object[]) {
  const alerts: Record<string, any>[] = [];
  const controls = new Map<string, Record<string, any>>();
  const audit: any[] = [];
  const match = (a: any, w: any): boolean =>
    Object.entries(w).every(([k, v]: [string, any]) =>
      k === "OR" ? v.some((x: any) => match(a, x)) : v && typeof v === "object" && !(v instanceof Date) ? (v.not === undefined || a[k] !== v.not) && (!v.in || v.in.includes(a[k])) && (!v.gte || (a[k] && a[k] >= v.gte)) : a[k] === v
    );
  const db: any = {
    waAlert: {
      findMany: async ({ where }: any) => alerts.filter((a) => match(a, where)).map((a) => ({ ...a })),
      findUnique: async ({ where }: any) => alerts.find((a) => match(a, where)) ?? null,
      createMany: async ({ data }: any) => void data.forEach((d: any) => alerts.some((a) => a.openKey === d.openKey) || alerts.push({ id: String(alerts.length + 1), status: "OPEN", resolvedAt: null, resolvedBy: null, suspendedScope: null, ...d })),
      updateMany: async ({ where, data }: any) => void alerts.filter((a) => match(a, where)).forEach((a) => Object.assign(a, data)),
      update: async ({ where, data }: any) => void Object.assign(alerts.find((a) => match(a, where))!, data),
    },
    waControlState: {
      createMany: async ({ data }: any) => void data.forEach((d: any) => controls.has(d.scope) || controls.set(d.scope, { state: "RUNNING", ...d })),
      updateMany: async ({ where, data }: any) => {
        const row = controls.get(where.scope)!;
        if (row.state !== where.state) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    },
    opsAuditLog: { create: async ({ data }: any) => void audit.push(data) },
    waMessageEvent: { findMany: async () => message(), count: async () => 5, groupBy: async () => [] },
    waOpsEvent: { findMany: async () => [], groupBy: async () => [] },
    waChannel: { findUnique: async () => ({ connectionState: "OPEN" }) },
    waConversation: { findMany: async () => [] },
    $queryRaw: async () => [],
    $transaction: async (f: any) => f(db),
  };
  return { db, alerts, controls, audit };
}

const at = (min: number) => new Date(Date.parse("2026-12-20T09:00:00Z") + min * 60_000);
const repeats = (n: number, now: Date) => Array.from({ length: n }, () => ({ chatJid: "a", direction: "OUT", outcome: "SENT", workflow: "BOOKING", textHash: "x", inReplyToId: null, occurredAt: now }));

describe("RiskMonitor", () => {
  it("opens one alert, updates it, and closes it once normal for 30 minutes", async () => {
    let n = 4;
    let now = at(0);
    const { db, alerts, controls } = fakeDb(() => repeats(n, now));
    const m = new RiskMonitor(db, "t", () => false);
    for (const min of [0, 1, 20]) await m.tick((now = at(min)));
    const repeated = () => alerts.filter((a) => a.detector === "REPEATED_REPLY");
    expect(repeated()).toHaveLength(1);
    expect(repeated()[0]).toMatchObject({ status: "OPEN", severity: "HIGH", lastSeenAt: at(20) });
    expect(controls.size).toBe(0); // protection is off: nothing is paused
    n = 0;
    await m.tick((now = at(40)));
    expect(repeated()[0].status).toBe("OPEN");
    await m.tick((now = at(51)));
    expect(repeated()[0]).toMatchObject({ status: "RESOLVED", openKey: null, resolvedBy: null });
  });

  it("protection pauses only that job, once, and never undoes a person's resume", async () => {
    const now = at(0);
    const { db, controls, audit } = fakeDb(() => repeats(8, now));
    const m = new RiskMonitor(db, "t", () => true);
    await m.tick(now);
    expect([...controls.keys()]).toEqual(["BOOKING"]);
    expect(controls.get("BOOKING")).toMatchObject({ state: "SUSPENDED_AUTO" });
    expect(audit).toHaveLength(1);
    controls.get("BOOKING")!.state = "RUNNING";
    await m.tick(at(1));
    expect(controls.get("BOOKING")!.state).toBe("RUNNING");
  });

  it("without the alerts table it says so and waits, never throwing", async () => {
    const { db } = fakeDb(() => []);
    db.waAlert.findMany = vi.fn(async () => Promise.reject(Object.assign(new Error("no table"), { code: "P2021" })));
    const m = new RiskMonitor(db, "t", () => false);
    await m.tick(at(0));
    await m.tick(at(1));
    expect(db.waAlert.findMany).toHaveBeenCalledTimes(1);
    await m.tick(at(11));
    expect(db.waAlert.findMany).toHaveBeenCalledTimes(2);
  });

  it("leaves the hours of a spike out of what is normal", () => {
    expect([...spikeHours([{ detector: "SPIKE", openedAt: at(10), lastSeenAt: at(70) }])]).toEqual(["2026-12-20T08:00:00.000Z", "2026-12-20T09:00:00.000Z", "2026-12-20T10:00:00.000Z"]);
  });
});
