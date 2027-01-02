import webpush from "web-push";
import { prisma } from "../airline-connectors/storage/prismaClient";
import { naira } from "./engine";
import { AuctionError, shownName } from "./access";

// Alerts that reach a bidder's phone with the auction closed. Uses the same
// VAPID keys as the back office alerts; without them nothing is sent.

let ready: boolean | undefined;
function configured(): boolean {
  if (ready === undefined) {
    const { VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv } = process.env;
    ready = Boolean(pub && priv);
    if (pub && priv) webpush.setVapidDetails("https://www.tdislogistics.agency", pub, priv);
  }
  return ready;
}

// The server calls the address a browser gives it, so only the real push
// services are accepted.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/];
export function isPushAddress(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string" || endpoint.length > 1000) return false;
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && !u.port && !u.username && PUSH_HOSTS.some((h) => h.test(u.hostname));
  } catch {
    return false;
  }
}

type Settings = { early: boolean; minute: boolean; outbid: boolean };

export async function saveDevice(bidderId: string, body: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown }; settings?: Partial<Settings> }) {
  const { endpoint, keys, settings } = body;
  if (!isPushAddress(endpoint) || typeof keys?.p256dh !== "string" || typeof keys.auth !== "string" || keys.p256dh.length > 200 || keys.auth.length > 100)
    throw new AuctionError(400, "This device can't receive alerts");
  const data = { bidderId, p256dh: keys.p256dh, auth: keys.auth, early: settings?.early !== false, minute: settings?.minute !== false, outbid: settings?.outbid !== false };
  await prisma.auctionDevice.upsert({ where: { endpoint }, update: data, create: { endpoint, ...data } });
}

type Message = { title: string; body: string; lot?: string; tag: string };

async function send(bidderIds: string[], only: keyof Settings | null, ttl: number, message: (bidderId: string) => Message): Promise<number> {
  if (!configured() || !bidderIds.length) return 0;
  const devices = await prisma.auctionDevice.findMany({ where: { bidderId: { in: bidderIds }, bidder: { status: "APPROVED" }, ...(only ? { [only]: true } : {}) } });
  let sent = 0;
  for (let i = 0; i < devices.length; i += 50) {
    await Promise.all(devices.slice(i, i + 50).map(async (d) => {
      try {
        await webpush.sendNotification({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, JSON.stringify(message(d.bidderId)), { TTL: ttl, urgency: "high", timeout: 8000 });
        sent++;
      } catch (err) {
        const code = (err as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await prisma.auctionDevice.deleteMany({ where: { endpoint: d.endpoint } }).catch(() => {});
        else console.warn(`[auction] alert not sent (${code ?? "no answer"})`);
      }
    }));
  }
  return sent;
}

export const sendTest = (bidderId: string) => send([bidderId], null, 60, () => ({ title: "Test alert from TDIS Auction", body: "Alerts reach this device even when the auction is closed.", tag: "test" }));

export async function alertOutbid(lotId: string, previous: string) {
  const lot = await prisma.auctionLot.findUnique({ where: { id: lotId }, include: { topBidder: true } });
  if (!lot?.topBidder || lot.topAmount === null || lot.topBidderId === previous) return;
  const ttl = Math.floor((lot.endsAt.getTime() - Date.now()) / 1000);
  if (ttl < 3) return;
  const body = `${lot.title} is at ${naira(lot.topAmount)}. Bid ${naira(lot.topAmount + lot.step)} to take it back.`;
  await send([previous], "outbid", ttl, () => ({ title: `${shownName(lot.topBidder!)} took the key from you`, body, lot: lot.id, tag: `${lot.id}-outbid` }));
}

const followersOf = async (lotId: string) => {
  const [bids, watches] = await Promise.all([
    prisma.auctionBid.findMany({ where: { lotId }, distinct: ["bidderId"], select: { bidderId: true } }),
    prisma.auctionWatch.findMany({ where: { lotId }, select: { bidderId: true } }),
  ]);
  return [...new Set([...bids, ...watches].map((x) => x.bidderId))];
};

export async function alertCancelled(lotId: string, title: string) {
  await send(await followersOf(lotId), null, 6 * 3600, () => ({ title: `Cancelled: ${title}`, body: "TDIS has cancelled this auction. No one has won it.", lot: undefined, tag: `${lotId}-result` }));
}

/** Sends whatever is due. Safe to call often and from several places at once. */
export async function sendDueAlerts(now = Date.now()): Promise<number> {
  if (!configured()) return 0;
  const lots = await prisma.auctionLot.findMany({
    where: { status: "PUBLISHED", opensAt: { lte: new Date(now) }, endsAt: { gt: new Date(now - 30 * 60_000), lte: new Date(now + 300_000) } },
    include: { topBidder: true },
  });
  let sent = 0;
  for (const lot of lots) {
    const left = Math.round((lot.endsAt.getTime() - now) / 1000);
    if (left <= 0 && left > -2) continue; // let a last-instant bid land first
    const kind = left > 60 ? "early" : left > 0 ? "minute" : "result";
    const claim = await prisma.auctionAlert.createMany({ data: [{ key: `${lot.id}:${kind}` }], skipDuplicates: true });
    if (!claim.count) continue;
    const price = naira(lot.topAmount ?? lot.start);
    const next = naira(lot.topAmount === null ? lot.start : lot.topAmount + lot.step);
    sent += await send(await followersOf(lot.id), kind === "result" ? null : kind, kind === "result" ? 6 * 3600 : Math.max(5, left), (bidderId) => {
      const leads = lot.topBidderId === bidderId;
      if (kind === "result")
        return leads
          ? { title: `You won: ${lot.title}`, body: `Unlocked with your bid of ${price}. Open it to see your key turn.`, lot: lot.id, tag: `${lot.id}-result` }
          : { title: `Closed: ${lot.title}`, body: lot.topBidder ? `${shownName(lot.topBidder)} unlocked it at ${price}.` : "It closed without a bid.", lot: lot.id, tag: `${lot.id}-result` };
      const time = left > 90 ? `${Math.round(left / 60)} minutes` : left > 45 ? "1 minute" : `${left} seconds`;
      return { title: `${time} left: ${lot.title}`, body: leads ? `You hold the key at ${price}.` : `Now at ${price}. Bid ${next} to take the key.`, lot: lot.id, tag: `${lot.id}-closing` };
    });
  }
  return sent;
}

let lastLook = 0;
/** Called while people have the auction open, in case the connector's timer is down. */
export async function lookForDueAlerts() {
  if (Date.now() - lastLook < 5000) return;
  lastLook = Date.now();
  await sendDueAlerts().catch((err) => console.error("[auction] due alerts failed:", err));
}
