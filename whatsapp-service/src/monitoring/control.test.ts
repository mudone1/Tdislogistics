import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ControlState, type ControlRow } from "./control";
import { EventRecorder } from "./recorder";
import { WaGateway, type HoldItem } from "./gateway";
import { OutboxReleaser, type OutboxItem, type OutboxStore } from "./outbox";
import type { MonitoringStore, OpsEventRow, Workflow, MessageEventRow, OutcomeUpdate } from "./types";

const row = (scope: ControlRow["scope"], state: ControlRow["state"], version = 1): ControlRow => ({ scope, state, reason: "test", changedAt: new Date().toISOString(), version });

function tmpFile() {
  return join(mkdtempSync(join(tmpdir(), "tdis-control-")), "state.json");
}

describe("ControlState", () => {
  it("pauses everything on GLOBAL, and only the named workflow otherwise", async () => {
    const c = new ControlState(async () => [row("GLOBAL", "RUNNING"), row("OCR", "PAUSED_MANUAL")], null);
    await c.refresh();
    expect(c.isPaused("OCR")).toBe(true);
    expect(c.isPaused("BOOKING")).toBe(false);
    expect(c.isPaused()).toBe(false);
    expect(c.pausedBy("OCR")).toBe("OCR");

    const g = new ControlState(async () => [row("GLOBAL", "PAUSED_MANUAL"), row("OCR", "PAUSED_MANUAL")], null);
    await g.refresh();
    expect(g.isPaused()).toBe(true);
    expect(g.isPaused("BOOKING")).toBe(true);
    expect(g.pausedBy("OCR")).toBe("GLOBAL");
  });

  it("keeps the last known state when the database becomes unreachable", async () => {
    let fail = false;
    const c = new ControlState(async () => {
      if (fail) throw new Error("db down");
      return [row("GLOBAL", "PAUSED_MANUAL")];
    }, null);
    await c.refresh();
    fail = true;
    await c.refresh();
    expect(c.isPaused()).toBe(true);
    expect(c.snapshot().lastRefreshError).toBe("db down");
  });

  it("comes back up paused after a restart even if the database is down (local file)", async () => {
    const file = tmpFile();
    const before = new ControlState(async () => [row("GLOBAL", "PAUSED_MANUAL", 3)], file);
    await before.refresh();
    expect(JSON.parse(readFileSync(file, "utf8")).rows[0].state).toBe("PAUSED_MANUAL");

    const afterRestart = new ControlState(async () => {
      throw new Error("db down");
    }, file);
    expect(afterRestart.isPaused()).toBe(true); // before any refresh at all
    await afterRestart.refresh();
    expect(afterRestart.isPaused()).toBe(true);
    expect(afterRestart.snapshot().loadedFrom).toBe("file");
  });

  it("notifies listeners only when a state actually changes", async () => {
    let rows = [row("GLOBAL", "RUNNING", 1)];
    const c = new ControlState(async () => rows, null);
    const seen: string[] = [];
    c.onChange((_p, n) => seen.push(n.get("GLOBAL")!.state));
    await c.refresh();
    await c.refresh();
    rows = [row("GLOBAL", "PAUSED_MANUAL", 2)];
    await c.refresh();
    expect(seen).toEqual(["RUNNING", "PAUSED_MANUAL"]);
  });
});

// ── Gateway enforcement ──
class MemStore implements MonitoringStore {
  events: MessageEventRow[] = [];
  ops: OpsEventRow[] = [];
  async ensureChannel() {}
  async insertMessageEvents(rows: MessageEventRow[]) {
    this.events.push(...rows);
  }
  async applyOutcomeUpdates(updates: OutcomeUpdate[]) {
    for (const u of updates) {
      const e = this.events.find((x) => x.waMessageId === u.waMessageId && x.direction === u.direction);
      if (e) e.outcome = u.outcome;
    }
  }
  async upsertConversations() {}
  async upsertParticipants() {}
  async insertOpsEvents(rows: OpsEventRow[]) {
    this.ops.push(...rows);
  }
  async sentEventAt() {
    return null;
  }
  async hasInboundEvent() {
    return false;
  }
}

let store: MemStore;
let recorder: EventRecorder;
let sent: string[];
let held: HoldItem[];
let paused: Set<string>;
let gateway: WaGateway;

beforeEach(() => {
  store = new MemStore();
  recorder = new EventRecorder(store, { log: () => {} });
  sent = [];
  held = [];
  paused = new Set();
  gateway = new WaGateway(
    "primary",
    async (_jid, p) => {
      sent.push(p.kind === "text" ? p.text : `[image] ${p.caption ?? ""}`);
      return `OUT${sent.length}`;
    },
    recorder,
    () => new Date(),
    {
      pausedBy: (w: Workflow) => (paused.has("GLOBAL") ? "GLOBAL" : paused.has(w) ? w : null),
      hold: async (item) => {
        held.push(item);
      },
    }
  );
});

describe("WaGateway pause enforcement", () => {
  it("sends nothing while globally paused — for any workflow, including scheduled reports", async () => {
    paused.add("GLOBAL");
    for (const w of ["GENERAL", "FLIGHT_SEARCH", "REPORTS", "BALANCE", "OCR"] as Workflow[]) {
      expect(await gateway.send("g@g.us", { kind: "text", text: "x" }, { workflow: w })).toBeNull();
    }
    expect(sent).toEqual([]);
    await recorder.flush();
    expect(store.ops.every((o) => o.type === "SEND_SUPPRESSED_PAUSED")).toBe(true);
  });

  it("blocks only the paused workflow", async () => {
    paused.add("OCR");
    await gateway.send("c@s.whatsapp.net", { kind: "text", text: "ABC123\nJOHN DOE" }, { workflow: "OCR" });
    await gateway.send("c@s.whatsapp.net", { kind: "text", text: "Fares..." }, { workflow: "FLIGHT_SEARCH" });
    expect(sent).toEqual(["Fares..."]);
  });

  it("holds booking results (image captions as text) instead of dropping them, and marks the inbound deferred", async () => {
    paused.add("BOOKING");
    recorder.recordMessage({
      channelId: "primary", chatJid: "c@s.whatsapp.net", conversationKind: "PERSONAL", participantJid: "c@s.whatsapp.net",
      waMessageId: "IN1", direction: "IN", contentType: "TEXT", workflow: null, outcome: "RECEIVED", outcomeReason: null,
      inReplyToId: null, isAutomated: false, textHash: null, errorDetail: null, latencyMs: null, occurredAt: new Date(),
    });
    await gateway.send("c@s.whatsapp.net", { kind: "image", buffer: Buffer.from("png"), caption: "PNR: XYZ789" }, { workflow: "BOOKING", inReplyToId: "IN1" });
    expect(sent).toEqual([]);
    expect(held).toHaveLength(1);
    expect(held[0]).toMatchObject({ text: "PNR: XYZ789", workflow: "BOOKING", priority: 0, inReplyToId: "IN1" });
    expect(held[0].expiresAt.getTime()).toBeGreaterThan(Date.now() + 5 * 3600_000);
    await recorder.flush();
    expect(store.events.find((e) => e.waMessageId === "IN1")?.outcome).toBe("DEFERRED");
    expect(store.ops.map((o) => o.type)).toEqual(["SEND_HELD_PAUSED"]);
  });

  it("sends normally once resumed", async () => {
    paused.add("GLOBAL");
    await gateway.send("c@s.whatsapp.net", { kind: "text", text: "one" }, { workflow: "GENERAL" });
    paused.clear();
    await gateway.send("c@s.whatsapp.net", { kind: "text", text: "two" }, { workflow: "GENERAL" });
    expect(sent).toEqual(["two"]);
  });
});

// ── Outbox release ──
class MemOutbox implements OutboxStore {
  items: (OutboxItem & { status: string; priority: number; createdAt: number })[] = [];
  async holdOutbox() {}
  async claimNextOutbox(_c: string, pausedWorkflows: Workflow[]) {
    const next = this.items
      .filter((i) => i.status === "HELD" && !pausedWorkflows.includes(i.workflow))
      .sort((a, b) => a.priority - b.priority || a.createdAt - b.createdAt)[0];
    if (!next) return null;
    next.status = "SENDING";
    return next;
  }
  async finishOutbox(id: string, status: string) {
    this.items.find((i) => i.id === id)!.status = status;
  }
  async failInterruptedOutbox() {
    return 0;
  }
}

describe("OutboxReleaser", () => {
  it("releases nothing while paused, then one message per tick after resume, discarding expired ones", async () => {
    const outbox = new MemOutbox();
    const future = new Date(Date.now() + 3600_000);
    outbox.items.push(
      { id: "a", chatJid: "c@s.whatsapp.net", workflow: "BOOKING", inReplyToId: null, text: "PNR A", expiresAt: future, status: "HELD", priority: 0, createdAt: 1 },
      { id: "b", chatJid: "c@s.whatsapp.net", workflow: "BOOKING", inReplyToId: null, text: "PNR B (stale)", expiresAt: new Date(Date.now() - 1000), status: "HELD", priority: 0, createdAt: 2 },
      { id: "c", chatJid: "c@s.whatsapp.net", workflow: "BOOKING", inReplyToId: null, text: "PNR C", expiresAt: future, status: "HELD", priority: 0, createdAt: 3 }
    );
    let rows = [row("GLOBAL", "PAUSED_MANUAL")];
    const control = new ControlState(async () => rows, null);
    await control.refresh();
    const releaser = new OutboxReleaser("primary", outbox, gateway, control);

    await releaser.tick();
    expect(sent).toEqual([]);

    rows = [row("GLOBAL", "RUNNING", 2), row("BOOKING", "PAUSED_MANUAL", 2)];
    await control.refresh();
    await releaser.tick();
    expect(sent).toEqual([]); // booking itself still paused

    rows = [row("GLOBAL", "RUNNING", 3), row("BOOKING", "RUNNING", 3)];
    await control.refresh();
    await releaser.tick();
    expect(sent).toEqual(["PNR A"]);
    await releaser.tick();
    expect(outbox.items.find((i) => i.id === "b")!.status).toBe("DISCARDED_EXPIRED");
    expect(sent).toEqual(["PNR A"]);
    await releaser.tick();
    expect(sent).toEqual(["PNR A", "PNR C"]);
  });
});

it("a queued update with a picture goes out as that picture, its text the caption", async () => {
  const outbox = new MemOutbox();
  outbox.items.push({ id: "p", chatJid: "c@g.us", workflow: "BOOKING", inReplyToId: null, text: "caption", image: Buffer.from("png"), expiresAt: new Date(Date.now() + 60_000), status: "HELD", priority: 5, createdAt: 1 });
  const control = new ControlState(async () => [row("GLOBAL", "RUNNING")], null);
  await control.refresh();
  const out: unknown[] = [];
  await new OutboxReleaser("second", outbox, { deliver: async (_c: string, p: unknown) => void out.push(p) } as never, control).tick();
  expect(out).toEqual([{ kind: "image", buffer: Buffer.from("png"), caption: "caption" }]);
  expect(outbox.items[0].status).toBe("SENT");
});

it("a queued guide goes out as a PDF with its own file name", async () => {
  const outbox = new MemOutbox();
  outbox.items.push({ id: "g", chatJid: "c@g.us", workflow: "BOOKING", inReplyToId: null, text: "caption", pdf: { buffer: Buffer.from("%PDF"), fileName: "Guide.pdf" }, expiresAt: new Date(Date.now() + 60_000), status: "HELD", priority: 5, createdAt: 1 });
  const control = new ControlState(async () => [row("GLOBAL", "RUNNING")], null);
  await control.refresh();
  const out: unknown[] = [];
  await new OutboxReleaser("second", outbox, { deliver: async (_c: string, p: unknown) => void out.push(p) } as never, control).tick();
  expect(out).toEqual([{ kind: "pdf", buffer: Buffer.from("%PDF"), fileName: "Guide.pdf", caption: "caption" }]);
  expect(outbox.items[0].status).toBe("SENT");
});
