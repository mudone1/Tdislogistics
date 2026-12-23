"use client";

import { useEffect, useRef } from "react";
import { useApp } from "@/lib/store";
import { requestNotificationPermission } from "@/lib/notifications";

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

async function notifyDevice(title: string, body: string): Promise<void> {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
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

  // Notifications need a tap or click first, never asked on page load.
  useEffect(() => {
    const ask = () => requestNotificationPermission();
    document.addEventListener("click", ask, { once: true });
    return () => document.removeEventListener("click", ask);
  }, []);

  useEffect(() => {
    let stopped = false;
    const check = async () => {
      try {
        const res = await fetch("/api/balances", { cache: "no-store" });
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
