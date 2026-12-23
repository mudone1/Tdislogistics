// Back office push alerts (TDIS, 2026-12-23): a notification on every phone
// and computer that allowed them, even with the app closed. Used by the
// connector (balances the bot reads) and the site (manual syncs).
//
// Needs VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY (TDIS sets them on Vercel and
// Railway); without them nothing is sent.

import webpush from "web-push";
import { prisma } from "../airline-connectors/storage/prismaClient";

let ready: boolean | null = null;
function configured(): boolean {
  if (ready != null) return ready;
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  ready = !!(pub && priv);
  if (ready) webpush.setVapidDetails("https://www.tdislogistics.agency", pub!, priv!);
  else console.warn("[push] VAPID keys not set: push alerts are off");
  return ready;
}

export interface PushAlert {
  title: string;
  body: string;
  /** Where a tap opens. */
  url?: string;
  /** Same tag: a newer alert replaces the older one on the phone. */
  tag?: string;
}

/** Sends to every saved phone/computer; ones the browser has dropped are removed. */
export async function sendPushAlert(alert: PushAlert, only?: { staffId: string }): Promise<number> {
  if (!configured()) return 0;
  const subs = await prisma.pushSubscription.findMany(only ? { where: { staffId: only.staffId } } : undefined);
  const payload = JSON.stringify({ url: "/back-office", ...alert });
  let sent = 0;
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 6 * 3600 });
        sent++;
      } catch (err) {
        const code = (err as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await prisma.pushSubscription.delete({ where: { id: s.id } }).catch(() => {});
        else console.warn(`[push] send failed (${code ?? "?"}): ${err instanceof Error ? err.message : err}`);
      }
    })
  );
  return sent;
}

const naira = (n: number) => `₦${Math.round(n).toLocaleString("en-US")}`;

/** "Enugu Air balance synced: ₦4,235,148 (−₦116,882)" */
export function balanceAlertText(name: string, balance: number, previous: number | null | undefined): string {
  const change = previous != null && Math.round(balance - previous) !== 0 ? balance - previous : null;
  return `${name} balance synced: ${naira(balance)}${change != null ? ` (${change > 0 ? "+" : "−"}${naira(Math.abs(change))})` : ""}`;
}
