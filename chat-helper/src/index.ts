import "dotenv/config";
import { timingSafeEqual } from "node:crypto";
import express from "express";
import QRCode from "qrcode";
import { providers } from "./ai";
import { connect, connection, ownerSet, store } from "./whatsapp";

const PORT = Number(process.env.PORT) || 4300;
const QR_KEY = process.env.QR_KEY ?? "";

const missing = [!ownerSet() && "OWNER_NUMBER", QR_KEY.length < 16 && "QR_KEY (16 characters or more)", !providers().length && "an AI key"].filter(Boolean);
if (missing.length) {
  console.error(`[chat-helper] not starting, please set: ${missing.join(", ")}`);
  process.exit(1);
}

function allowed(given: unknown): boolean {
  const a = Buffer.from(typeof given === "string" ? given : "");
  const b = Buffer.from(QR_KEY);
  return a.length === b.length && timingSafeEqual(a, b);
}

const app = express();
app.disable("x-powered-by");
app.get("/internal/health", (_req, res) => void res.json({ ok: true }));

app.get("/qr", async (req, res) => {
  if (!allowed(req.query.key)) return void res.status(404).send("Not found");
  const { qr, status } = connection();
  const page = (body: string, refresh: number) =>
    `<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer">${refresh ? `<meta http-equiv="refresh" content="${refresh}">` : ""}<title>Link WhatsApp</title></head><body style="font-family:sans-serif;text-align:center;padding:40px">${body}</body></html>`;
  res.setHeader("Cache-Control", "no-store");
  if (status === "open") return void res.send(page("<h2>Connected</h2><p>Your WhatsApp is linked. Nothing to scan.</p>", 0));
  if (!qr) return void res.send(page("<p>Getting a QR code…</p>", 2));
  const image = await QRCode.toDataURL(qr, { width: 400, margin: 2 });
  res.send(page(`<h2>Scan with your personal WhatsApp</h2><p>Settings, Linked devices, Link a device</p><img src="${image}" alt="WhatsApp QR code">`, 15));
});

app.listen(PORT, () => console.log(`[chat-helper] listening on :${PORT}`));

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    store.flush();
    process.exit(0);
  });
}

// The WhatsApp library makes requests nothing waits on; one refused must not stop the service.
process.on("unhandledRejection", (err) => console.error("[chat-helper] unhandled:", err instanceof Error ? err.message : "unknown error"));

connect().catch((err) => {
  console.error("[chat-helper] could not start WhatsApp:", err instanceof Error ? err.message : err);
  process.exit(1);
});
