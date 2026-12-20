import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { confirmStatuses, type WaNode } from "./statusAck";
import { hideKeysFromLogs, withoutKeys } from "./hideKeys";

afterEach(() => vi.restoreAllMocks());

describe("contacts' Status posts", () => {
  it("are confirmed, and nothing else is; a new kind is logged once", () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const ws = new EventEmitter();
    const sendMessageAck = vi.fn(async (_n: never) => {});
    confirmStatuses({ ws, sendMessageAck });
    const status: WaNode = { tag: "status", attrs: { id: "3A17", type: "media", from: "status@broadcast" } };
    for (const n of [status, { tag: "message", attrs: { id: "x" } }, { tag: "novel", attrs: { id: "y" } }, { tag: "novel", attrs: { id: "z" } }]) {
      ws.emit("frame", n);
      ws.emit(`CB:${n.tag}`, n);
    }
    ws.emit("frame", new Uint8Array(3));
    expect(sendMessageAck.mock.calls).toEqual([[status]]);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("keys in the logs", () => {
  it("a session is hidden, everything else is printed as it was", () => {
    const err = new Error("x");
    expect(withoutKeys(["Closing session:", { currentRatchet: { ephemeralKeyPair: { privKey: "secret" } } }])).toEqual(["Closing session:", "[session hidden]"]);
    expect(withoutKeys(["a", err, 3, null, { b: 1 }])).toEqual(["a", err, 3, null, { b: 1 }]);
  });

  it("on every level", () => {
    const seen: unknown[][] = [];
    const fake = Object.fromEntries(["log", "info", "warn", "error", "debug"].map((l) => [l, (...a: unknown[]) => seen.push(a)])) as unknown as Console;
    hideKeysFromLogs(fake);
    fake.info("s", { indexInfo: {} });
    fake.warn("s", { indexInfo: {} });
    expect(seen).toEqual([["s", "[session hidden]"], ["s", "[session hidden]"]]);
  });
});
