import type { Prisma } from "@prisma/client";
import { prisma } from "../airline-connectors/storage/prismaClient";
import { AuctionError } from "./access";
import { clearRoom } from "./bids";

// What staff do in the back office: lots, photos and the record of who did it.

export const CATEGORIES = ["Travel", "Vehicles", "Gadgets", "Other"];

export async function record(staff: { id: string; email: string }, action: string, target: string, detail?: Prisma.InputJsonValue) {
  await prisma.opsAuditLog.create({ data: { actor: staff.id, email: staff.email, action, target, detail } });
}

const words = (v: unknown, max: number) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "");
const amount = (v: unknown, name: string) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < 1 || n > 1_000_000_000) throw new AuctionError(400, `${name} must be a whole number of naira`);
  return n;
};

export type LotInput = { title?: unknown; summary?: unknown; facts?: unknown; category?: unknown; start?: unknown; step?: unknown; opensAt?: unknown; endsAt?: unknown };

export function readLot(b: LotInput) {
  const title = words(b.title, 90);
  if (title.length < 3) throw new AuctionError(400, "Give the lot a title");
  if (!CATEGORIES.includes(b.category as string)) throw new AuctionError(400, "Choose a type");
  const opensAt = new Date(String(b.opensAt));
  const endsAt = new Date(String(b.endsAt));
  if (isNaN(+opensAt) || isNaN(+endsAt)) throw new AuctionError(400, "Set when bidding opens and closes");
  if (+endsAt - +opensAt < 60_000) throw new AuctionError(400, "Bidding must close after it opens");
  const facts = (Array.isArray(b.facts) ? b.facts : []).slice(0, 8)
    .map((f) => (Array.isArray(f) ? [words(f[0], 30), words(f[1], 80)] : ["", ""])).filter(([k, v]) => k && v);
  return { title, summary: words(b.summary, 240), category: b.category as string, facts, start: amount(b.start, "The starting price"), step: amount(b.step, "The bid step"), opensAt, endsAt };
}

/** A picture sent as a data URL, checked by its own bytes rather than its label. */
export function readPhoto(dataUrl: unknown): { mime: string; data: Uint8Array<ArrayBuffer> } {
  const m = typeof dataUrl === "string" && dataUrl.length < 2_800_000 ? /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl) : null;
  const data = new Uint8Array(Buffer.from(m?.[1] ?? "", "base64"));
  const head = Buffer.from(data.subarray(0, 12));
  const mime = head.subarray(0, 3).toString("hex") === "ffd8ff" ? "image/jpeg"
    : head.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" ? "image/png"
      : head.subarray(0, 4).toString() === "RIFF" && head.subarray(8, 12).toString() === "WEBP" ? "image/webp" : null;
  if (!mime) throw new AuctionError(400, "Use a JPEG, PNG or WebP picture under 2 MB");
  return { mime, data };
}

export async function saveLot(id: string | null, body: LotInput & { photo?: unknown }, staffId: string): Promise<string> {
  const lot = readLot(body);
  if (id) {
    const current = await prisma.auctionLot.findUnique({ where: { id }, select: { status: true } });
    if (!current) throw new AuctionError(404, "No such lot");
    if (current.status === "PUBLISHED" && +lot.endsAt < Date.now() + 60_000) throw new AuctionError(400, "The closing time must be at least a minute from now");
  }
  const photoId = body.photo ? (await prisma.auctionPhoto.create({ data: readPhoto(body.photo), select: { id: true } })).id : undefined;
  if (!id) return (await prisma.auctionLot.create({ data: { ...lot, photoId, createdBy: staffId } })).id;
  // The conditions are part of the update, so a bid landing now can't be edited under.
  const done = await prisma.auctionLot.updateMany({
    where: { id, bidCount: 0, OR: [{ status: "DRAFT" }, { status: "PUBLISHED", endsAt: { gt: new Date() } }] },
    data: { ...lot, ...(photoId ? { photoId } : {}) },
  });
  if (!done.count) throw new AuctionError(409, "This lot can't be changed: it has a bid, or it has ended");
  await prisma.auctionAlert.deleteMany({ where: { key: { startsWith: `${id}:` } } }); // the closing time may have moved
  clearRoom();
  return id;
}

export async function publishLot(id: string) {
  const lot = await prisma.auctionLot.findUnique({ where: { id } });
  if (!lot) throw new AuctionError(404, "No such lot");
  if (!lot.photoId) throw new AuctionError(400, "Add a picture before publishing");
  if (+lot.endsAt < Date.now() + 60_000) throw new AuctionError(400, "The closing time must be at least a minute from now");
  const done = await prisma.auctionLot.updateMany({ where: { id, status: "DRAFT" }, data: { status: "PUBLISHED" } });
  if (!done.count) throw new AuctionError(409, "Only a draft can be published");
  clearRoom();
}

export async function cancelLot(id: string): Promise<{ title: string; wasLive: boolean }> {
  const lot = await prisma.auctionLot.findUnique({ where: { id } });
  if (!lot) throw new AuctionError(404, "No such lot");
  // A finished auction has a winner; cancelling can't take that back.
  const done = await prisma.auctionLot.updateMany({ where: { id, OR: [{ status: "DRAFT" }, { status: "PUBLISHED", endsAt: { gt: new Date() } }] }, data: { status: "CANCELLED" } });
  if (!done.count) throw new AuctionError(409, "This auction has already ended");
  clearRoom();
  return { title: lot.title, wasLive: lot.status === "PUBLISHED" };
}
