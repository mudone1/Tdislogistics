// Service worker for the TDIS auction only (scope /auction). The agent
// dashboard keeps its own /sw.js. Bids and timers are never cached: old ones
// would mislead a bidder, so offline shows a plain message instead.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

const OFFLINE = `<!doctype html><html lang="en-NG"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>You're offline</title>
<body style="margin:0;min-height:100vh;display:grid;place-content:center;text-align:center;background:#001C8A;color:#fff;font:600 17px/1.5 system-ui;padding:24px">
<h1 style="font-size:32px;margin:0 0 8px">You're offline</h1><p style="margin:0 0 20px">Bids and timers need a connection.</p>
<button onclick="location.reload()" style="font:inherit;border:0;border-radius:99px;padding:14px 26px;background:#F2B53A;color:#0D143C">Try again</button>`;

self.addEventListener("fetch", (e) => {
  if (e.request.mode !== "navigate") return;
  e.respondWith(
    fetch(e.request).catch(() => new Response(OFFLINE, { headers: { "Content-Type": "text/html; charset=utf-8" } })),
  );
});

// For a server sending alerts while the app is closed. Payload: { title, body, lot, tag }
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { /* not JSON: show the default text */ }
  e.waitUntil(
    self.registration.showNotification(d.title || "TDIS Auction", {
      body: d.body || "An auction you follow is closing.",
      icon: "/auction/icon-192.png",
      badge: "/auction/badge-96.png",
      tag: d.tag,
      data: { lot: d.lot },
      vibrate: [120, 60, 120],
    }),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const lot = e.notification.data && e.notification.data.lot;
  const url = "/auction" + (lot ? "?lot=" + encodeURIComponent(lot) : "");
  e.waitUntil((async () => {
    const pages = await self.clients.matchAll({ type: "window" });
    const open = pages.find((c) => new URL(c.url).pathname.startsWith("/auction"));
    if (!open) return self.clients.openWindow(url);
    open.postMessage({ openLot: lot });
    return open.focus();
  })());
});
