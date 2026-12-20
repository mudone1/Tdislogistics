// WhatsApp delivers contacts' Status posts as "status" items of their own.
// Baileys doesn't know them and never confirms them, and WhatsApp closed both
// numbers' connections over it every 50 minutes (found 2026-12-20: "Stream
// Errored (ack) class=status"). They are confirmed here, and not read.

export interface WaNode {
  tag: string;
  attrs: Record<string, string>;
  content?: unknown;
}

interface StatusSocket {
  ws: { on(event: string, listener: (node: WaNode) => void): unknown };
  sendMessageAck(node: never): Promise<void>;
}

// What Baileys handles itself. Anything else is logged once: the next new
// kind of delivery would cause the same disconnects.
const KNOWN = new Set(["message", "call", "receipt", "notification", "ack", "iq", "ib", "success", "failure", "presence", "chatstate", "stream:error", "xmlstreamend", "status"]);
const reported = new Set<string>();

export function confirmStatuses(sock: StatusSocket): void {
  sock.ws.on("CB:status", (node) => {
    sock
      .sendMessageAck(node as never)
      .then(() => console.log(`[status] confirmed ${node.attrs.id} (${node.attrs.type ?? "no type"})`))
      .catch((err) => console.error(`[status] confirming ${node.attrs.id} failed:`, err instanceof Error ? err.message : err));
  });
  sock.ws.on("frame", (node) => {
    if (!node?.tag || KNOWN.has(node.tag) || reported.has(node.tag)) return;
    reported.add(node.tag);
    console.warn(`[whatsapp] new kind of delivery, not confirmed: ${node.tag} ${Object.keys(node.attrs ?? {}).join(",")}`);
  });
}
