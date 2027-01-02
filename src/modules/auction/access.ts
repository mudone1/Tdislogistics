import { createHash, randomBytes, randomInt } from "node:crypto";
import { prisma } from "../airline-connectors/storage/prismaClient";

// Who may bid. Staff add a customer (that is the approval) and send them a
// one-time code; using it signs that phone or computer in. Nobody can create
// their own access.

const COOKIE = "tdis_auction";
const SESSION_DAYS = 90;
const INVITE_HOURS = 72;
const DEVICE_CODE_MINUTES = 10;
const LETTERS = "23456789ABCDEFGHJKMNPQRSTVWXYZ"; // no 0/O, 1/I/L, U/V mix-ups

export class AuctionError extends Error {
  constructor(public readonly status: 400 | 401 | 403 | 404 | 409 | 429, message: string) {
    super(message);
  }
}

export type Bidder = { id: string; name: string };

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const tidy = (code: string) => code.toUpperCase().replace(/[^0-9A-Z]/g, "");

/** What other bidders see: "Ade K." */
export const shownName = (b: { firstName: string; lastName: string }) => `${b.firstName} ${b.lastName.charAt(0).toUpperCase()}.`;

export async function createJoinCode(bidderId: string, createdBy: string): Promise<{ code: string; expiresAt: Date }> {
  const code = Array.from({ length: 10 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
  const life = createdBy === "self" ? DEVICE_CODE_MINUTES * 60_000 : INVITE_HOURS * 3_600_000;
  const expiresAt = new Date(Date.now() + life);
  await prisma.$transaction([
    // A new code from the same source replaces the one before it.
    prisma.auctionJoinCode.deleteMany({ where: { bidderId, usedAt: null, createdBy: createdBy === "self" ? "self" : { not: "self" } } }),
    prisma.auctionJoinCode.create({ data: { codeHash: sha256(code), bidderId, createdBy, expiresAt } }),
  ]);
  return { code: `${code.slice(0, 5)}-${code.slice(5)}`, expiresAt };
}

/** Uses a code up and returns the cookie to set. */
export async function joinWithCode(raw: unknown, secure: boolean): Promise<string> {
  const code = typeof raw === "string" ? tidy(raw) : "";
  const codeHash = sha256(code);
  const now = new Date();
  const used = code.length === 10
    ? await prisma.auctionJoinCode.updateMany({
        where: { codeHash, usedAt: null, expiresAt: { gt: now }, bidder: { status: "APPROVED" } },
        data: { usedAt: now },
      })
    : { count: 0 };
  if (used.count !== 1) throw new AuctionError(400, "That code doesn't work. It may have been used already or run out. Ask TDIS for a new one.");
  const { bidderId } = await prisma.auctionJoinCode.findUniqueOrThrow({ where: { codeHash } });
  const token = randomBytes(32).toString("base64url");
  await prisma.auctionSession.create({ data: { tokenHash: sha256(token), bidderId, expiresAt: new Date(now.getTime() + SESSION_DAYS * 86_400_000) } });
  return cookie(token, SESSION_DAYS * 86_400, secure);
}

const cookie = (value: string, maxAge: number, secure: boolean) =>
  `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;

function tokenFrom(req: Request): string | null {
  const found = (req.headers.get("cookie") ?? "").split(";").map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE}=`));
  return found?.slice(COOKIE.length + 1) || null;
}

// The live page asks every second or two, so a sign-in is remembered for a
// few seconds. Placing a bid checks the approval again in the database.
const known = new Map<string, { bidder: Bidder; until: number }>();

export async function requireBidder(req: Request): Promise<Bidder> {
  if (req.method !== "GET" && req.headers.get("sec-fetch-site") === "cross-site") throw new AuctionError(403, "Not allowed from another site");
  const token = tokenFrom(req);
  if (!token) throw new AuctionError(401, "Join with your code first");
  const tokenHash = sha256(token);
  const hit = known.get(tokenHash);
  if (hit && hit.until > Date.now()) return hit.bidder;
  known.delete(tokenHash);
  const session = await prisma.auctionSession.findUnique({ where: { tokenHash }, include: { bidder: true } });
  if (!session || session.expiresAt <= new Date() || session.bidder.status !== "APPROVED") throw new AuctionError(401, "Join with your code first");
  const bidder = { id: session.bidder.id, name: session.bidder.firstName };
  if (known.size > 2000) known.clear();
  known.set(tokenHash, { bidder, until: Date.now() + 5000 });
  return bidder;
}

export async function leave(req: Request, secure: boolean): Promise<string> {
  const token = tokenFrom(req);
  if (token) {
    known.delete(sha256(token));
    await prisma.auctionSession.deleteMany({ where: { tokenHash: sha256(token) } });
  }
  return cookie("", 0, secure);
}

/** Blocking signs out every device and stops its alerts; bids already placed stay. */
export async function setBlocked(bidderId: string, blocked: boolean) {
  if (!blocked) return void (await prisma.auctionBidder.update({ where: { id: bidderId }, data: { status: "APPROVED" } }));
  await prisma.$transaction([
    prisma.auctionBidder.update({ where: { id: bidderId }, data: { status: "BLOCKED" } }),
    prisma.auctionSession.deleteMany({ where: { bidderId } }),
    prisma.auctionJoinCode.deleteMany({ where: { bidderId, usedAt: null } }),
    prisma.auctionDevice.deleteMany({ where: { bidderId } }),
  ]);
  known.clear();
}

/** 0803 123 4567 → +2348031234567. Null when it can't be a phone number. */
export function cleanPhone(raw: unknown): string | null {
  const s = typeof raw === "string" ? raw.replace(/[\s().-]/g, "") : "";
  const full = /^0\d{10}$/.test(s) ? `+234${s.slice(1)}` : /^234\d{10}$/.test(s) ? `+${s}` : s;
  return /^\+[1-9]\d{8,14}$/.test(full) ? full : null;
}

export const isHttps = (req: Request) => (req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol).startsWith("https");

export function auctionErrorResponse(err: unknown): Response {
  if (err instanceof AuctionError) return Response.json({ error: err.message }, { status: err.status, headers: { "cache-control": "no-store" } });
  console.error("[auction] unexpected error:", err);
  return Response.json({ error: "Something went wrong. Try again." }, { status: 500 });
}
