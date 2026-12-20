import { describe, it, expect, beforeEach } from "vitest";
import { randomBytes, createDecipheriv } from "node:crypto";
import { EventRecorder } from "./recorder";
import { WaGateway } from "./gateway";
import { contentTypeOf, conversationKindOf, encryptPii, maskPhone, phoneFrom, phoneOf, normalisedTextHash } from "./identity";
import { outcomeRank, outcomesBelow, type MessageEventRow, type MonitoringStore, type OpsEventRow, type OutcomeUpdate } from "./types";

// In-memory store with the same idempotency rules as the Prisma one.
class FakeStore implements MonitoringStore {
  events = new Map<string, MessageEventRow>();
  ops: OpsEventRow[] = [];
  conversations = new Map<string, unknown>();
  failNextInsert = false;
  async ensureChannel() {}
  async insertMessageEvents(rows: MessageEventRow[]) {
    if (this.failNextInsert) {
      this.failNextInsert = false;
      throw new Error("db down");
    }
    for (const r of rows) {
      const k = `${r.channelId}|${r.direction}|${r.waMessageId}`;
      if (!this.events.has(k)) this.events.set(k, { ...r });
    }
  }
  async applyOutcomeUpdates(updates: OutcomeUpdate[]) {
    for (const u of updates) {
      const row = this.events.get(`${u.channelId}|${u.direction}|${u.waMessageId}`);
      if (row && outcomesBelow(u.outcome, u.direction).includes(row.outcome)) {
        row.outcome = u.outcome;
        if (u.outcomeReason) row.outcomeReason = u.outcomeReason;
      }
    }
  }
  async upsertConversations(rows: { chatJid: string }[]) {
    rows.forEach((r) => this.conversations.set(r.chatJid, r));
  }
  async upsertParticipants() {}
  async insertOpsEvents(rows: OpsEventRow[]) {
    this.ops.push(...rows);
  }
  async hasSentEvent() {
    return false;
  }
  async hasInboundEvent(channelId: string, id: string) {
    return this.events.has(`${channelId}|IN|${id}`);
  }
  get(id: string, dir: "IN" | "OUT") {
    return this.events.get(`primary|${dir}|${id}`);
  }
}

function inbound(id: string, chatJid = "2348012345678@s.whatsapp.net"): MessageEventRow {
  return {
    channelId: "primary",
    chatJid,
    conversationKind: conversationKindOf(chatJid),
    participantJid: chatJid,
    waMessageId: id,
    direction: "IN",
    contentType: "TEXT",
    workflow: null,
    outcome: "RECEIVED",
    outcomeReason: null,
    inReplyToId: null,
    isAutomated: false,
    textHash: null,
    errorDetail: null,
    latencyMs: null,
    occurredAt: new Date(),
  };
}

let store: FakeStore;
let recorder: EventRecorder;
beforeEach(() => {
  store = new FakeStore();
  recorder = new EventRecorder(store, { log: () => {} });
});

describe("EventRecorder", () => {
  it("counts a redelivered message once, before and after flushing", async () => {
    recorder.recordMessage(inbound("A"));
    recorder.recordMessage(inbound("A"));
    await recorder.flush();
    recorder.recordMessage(inbound("A"));
    await recorder.flush();
    expect(store.events.size).toBe(1);
  });

  it("applies outcomes to buffered and already-flushed rows, never downgrading", async () => {
    recorder.recordMessage(inbound("A"));
    recorder.setOutcome("primary", "A", "IN", "ANSWERED");
    await recorder.flush();
    expect(store.get("A", "IN")?.outcome).toBe("ANSWERED");

    recorder.setOutcome("primary", "A", "IN", "IGNORED"); // lower rank — ignored
    await recorder.flush();
    expect(store.get("A", "IN")?.outcome).toBe("ANSWERED");

    recorder.setOutcome("primary", "A", "IN", "FAILED", "assistant_error");
    await recorder.flush();
    expect(store.get("A", "IN")).toMatchObject({ outcome: "FAILED", outcomeReason: "assistant_error" });
  });

  it("keeps rows and retries when the database write fails", async () => {
    recorder.recordMessage(inbound("A"));
    recorder.setOutcome("primary", "A", "IN", "ANSWERED");
    store.failNextInsert = true;
    await recorder.flush();
    expect(store.events.size).toBe(0);
    await recorder.flush();
    expect(store.get("A", "IN")?.outcome).toBe("ANSWERED");
  });

  it("drops oldest rows (and counts them) instead of growing without bound", () => {
    const small = new EventRecorder(store, { maxPending: 3, maxBuffered: 1000, log: () => {} });
    for (const id of ["1", "2", "3", "4", "5"]) small.recordMessage(inbound(id));
    expect(small.droppedRows).toBe(2);
  });
});

describe("WaGateway", () => {
  it("records a sent reply and marks the inbound message answered", async () => {
    const gw = new WaGateway("primary", async () => "OUT1", recorder);
    recorder.recordMessage(inbound("IN1"));
    await gw.send("2348012345678@s.whatsapp.net", { kind: "text", text: "Hello" }, { workflow: "GENERAL", inReplyToId: "IN1" });
    await recorder.flush();
    expect(store.get("OUT1", "OUT")).toMatchObject({ outcome: "SENT", inReplyToId: "IN1", workflow: "GENERAL", textHash: normalisedTextHash("hello") });
    expect(store.get("IN1", "IN")?.outcome).toBe("ANSWERED");
  });

  it("records a failed send, raises an ops event, and rethrows so existing error handling still runs", async () => {
    const gw = new WaGateway("primary", async () => {
      throw new Error("socket closed");
    }, recorder);
    recorder.recordMessage(inbound("IN1"));
    await expect(gw.send("x@s.whatsapp.net", { kind: "text", text: "Hi" }, { workflow: "BOOKING", inReplyToId: "IN1" })).rejects.toThrow("socket closed");
    await recorder.flush();
    const out = [...store.events.values()].find((e) => e.direction === "OUT");
    expect(out).toMatchObject({ outcome: "FAILED", workflow: "BOOKING" });
    expect(store.get("IN1", "IN")?.outcome).toBe("RECEIVED"); // a failed send doesn't answer anything
    expect(store.ops.map((o) => o.type)).toEqual(["SEND_FAILED"]);
  });

  it("applies delivery receipts only to messages the bot sent", async () => {
    const gw = new WaGateway("primary", async () => "OUT1", recorder);
    await gw.send("x@s.whatsapp.net", { kind: "text", text: "Hi" }, { workflow: "GENERAL" });
    await recorder.flush();
    gw.onReceipt("OUT1", "READ");
    gw.onReceipt("OUT1", "DELIVERED"); // late, lower — must not downgrade
    gw.onReceipt("HUMAN_SENT", "DELIVERED");
    await recorder.flush();
    expect(store.get("OUT1", "OUT")?.outcome).toBe("READ");
    expect(store.get("HUMAN_SENT", "OUT")).toBeUndefined();
  });
});

describe("identity helpers", () => {
  it("separates groups from personal chats by JID", () => {
    expect(conversationKindOf("120363000000000000@g.us")).toBe("GROUP");
    expect(conversationKindOf("2348012345678@s.whatsapp.net")).toBe("PERSONAL");
    expect(conversationKindOf("123456789@lid")).toBe("PERSONAL");
  });

  it("only treats @s.whatsapp.net JIDs as phone numbers, and masks them", () => {
    expect(phoneOf("2348012345678:12@s.whatsapp.net")).toBe("+2348012345678");
    expect(phoneOf("123456789@lid")).toBeNull();
    // Hidden-LID chats: the number comes from Baileys' senderPn / participantPn.
    expect(phoneFrom("123456789@lid", "2348012345678@s.whatsapp.net")).toBe("+2348012345678");
    expect(phoneFrom("2347000000001@s.whatsapp.net", "2348012345678@s.whatsapp.net")).toBe("+2347000000001");
    expect(phoneFrom("123456789@lid", null)).toBeNull();
    expect(maskPhone("+2348012345678")).toBe("+23480••••••78");
  });

  it("encrypts phone numbers with AES-256-GCM only when a valid key is configured", () => {
    const keyB64 = randomBytes(32).toString("base64");
    const enc = encryptPii("+2348012345678", keyB64)!;
    const [v, iv, tag, ct] = enc.split(":");
    expect(v).toBe("v1");
    const d = createDecipheriv("aes-256-gcm", Buffer.from(keyB64, "base64"), Buffer.from(iv, "base64"));
    d.setAuthTag(Buffer.from(tag, "base64"));
    expect(Buffer.concat([d.update(Buffer.from(ct, "base64")), d.final()]).toString()).toBe("+2348012345678");
    expect(encryptPii("+2348012345678", undefined)).toBeNull();
    expect(encryptPii("+2348012345678", "short")).toBeNull();
  });

  it("classifies content and skips protocol/reaction messages", () => {
    expect(contentTypeOf({ conversation: "hi" })).toBe("TEXT");
    expect(contentTypeOf({ documentMessage: {} })).toBe("DOCUMENT");
    expect(contentTypeOf({ reactionMessage: {} })).toBeNull();
    expect(contentTypeOf({ protocolMessage: {} })).toBeNull();
  });

  it("ranks outcomes so answered beats ignored and failed beats answered", () => {
    expect(outcomeRank("ANSWERED")).toBeGreaterThan(outcomeRank("IGNORED"));
    expect(outcomeRank("FAILED")).toBeGreaterThan(outcomeRank("ANSWERED"));
  });
});
