"use client";

import { useEffect, useRef } from "react";
import { useApp } from "@/lib/store";
import { staffFetch } from "@/modules/staff/ui/staffClient";

// A pop-up after every airline balance sync (TDIS, 2026-12-23): the back
// office checks the balances every minute, and each airline whose balance was
// synced since shows a toast on the page and, when allowed, a phone/computer
// notification (through the service worker, so it also works in the
// installed app).
const CHECK_EVERY_MS = 60_000;

interface Row {
  airline: string;
  displayName?: string;
  currentBalance: number | null;
  balanceChange: number | null;
  lastSynced: string | null;
}

const naira = (n: number) => `₦${Math.round(n).toLocaleString("en-US")}`;

export function syncMessage(row: Row): string {
  const name = row.displayName ?? row.airline;
  const amount = row.currentBalance != null ? naira(row.currentBalance) : "updated";
  const change = row.balanceChange ? ` (${row.balanceChange > 0 ? "+" : "−"}${naira(Math.abs(row.balanceChange))})` : "";
  return `${name} balance synced: ${amount}${change}`;
}

/** Push alerts (TDIS, 2026-12-23): this phone/computer gets them even with the app closed. */
let pushOn = false;
function keyBytes(base64url: string): Uint8Array {
  const b64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}
async function subscribeToPush(): Promise<void> {
  if (typeof Notification === "undefined" || !("serviceWorker" in navigator) || !("PushManager" in window)) return;
  if (Notification.permission === "default") await Notification.requestPermission().catch(() => "denied");
  if (Notification.permission !== "granted") return;
  try {
    const { key } = await fetch("/api/push/subscribe", { cache: "no-store" }).then((r) => r.json());
    if (!key) return;
    const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register("/sw.js"));
    await navigator.serviceWorker.ready;
    const sub =
      (await reg.pushManager.getSubscription()) ??
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) as BufferSource }));
    const res = await staffFetch("/api/push/subscribe", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(sub.toJSON()),
    });
    pushOn = res.ok;
  } catch (err) {
    console.warn("[push] subscribe failed:", err);
  }
}

async function notifyDevice(title: string, body: string): Promise<void> {
  // With push on, the phone already got it from the server.
  if (pushOn || typeof Notification === "undefined" || Notification.permission !== "granted") return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.showNotification(title, { body, icon: "/icons/icon-192.png", tag: body });
    else new Notification(title, { body, icon: "/icons/icon-192.png" });
  } catch {
    /* a browser that won't show it: the toast is still there */
  }
}

export default function BalanceSyncNotifier() {
  const { showToast } = useApp();
  const seen = useRef<Map<string, string | null> | null>(null);

  // Notifications need a tap or click first, never asked on page load; once
  // allowed, the subscription is renewed on every visit.
  useEffect(() => {
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      void subscribeToPush();
      return;
    }
    const ask = () => void subscribeToPush();
    document.addEventListener("click", ask, { once: true });
    return () => document.removeEventListener("click", ask);
  }, []);

  useEffect(() => {
    let stopped = false;
    const check = async () => {
      try {
        const res = await staffFetch("/api/balances", { cache: "no-store" });
        const data = await res.json();
        const rows: Row[] = Array.isArray(data.balances) ? data.balances : [];
        const before = seen.current;
        const now = new Map(rows.map((r) => [r.airline, r.lastSynced]));
        // The first look only remembers: opening the page replays nothing.
        if (before && !stopped) {
          for (const r of rows) {
            if (r.lastSynced && r.lastSynced !== before.get(r.airline)) {
              const message = syncMessage(r);
              showToast(message, "success");
              void notifyDevice("TDIS balance", message);
            }
          }
        }
        seen.current = now;
      } catch {
        /* next minute */
      }
    };
    void check();
    const timer = setInterval(check, CHECK_EVERY_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [showToast]);

  return null;
}
