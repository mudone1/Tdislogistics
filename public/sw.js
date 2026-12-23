// Minimal service worker — its main job right now is just being
// registered at all: Chrome/Android's PWA install criteria require an
// active service worker with a fetch handler, and iOS Web Push (a planned
// follow-up) requires one too. Deliberately no offline caching yet — that's
// a separate decision with its own tradeoffs (stale data risk on a
// dashboard that shows live balances), not bundled into this pass.

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", () => {
  // No-op passthrough — required for installability checks, but every
  // request still just goes to the network normally.
});

// Push alerts (TDIS, 2026-12-23): shown even with the back office closed.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "TDIS";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "",
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      tag: data.tag,
      renotify: !!data.tag,
      data: { url: data.url || "/back-office" },
    })
  );
});

// A tap opens the back office (or brings an open one forward).
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/back-office";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      for (const w of wins) {
        if (new URL(w.url).pathname.startsWith("/back-office") && "focus" in w) return w.focus();
      }
      return self.clients.openWindow(url);
    })
  );
});
