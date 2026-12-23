import { prisma } from "@/modules/airline-connectors/storage/prismaClient";
import { requireStaff, staffErrorResponse } from "@/modules/staff/staffAuth";

export const dynamic = "force-dynamic";

// GET — { key }: the public key the browser subscribes with (null: alerts off).
export async function GET() {
  return Response.json({ key: process.env.VAPID_PUBLIC_KEY ?? null });
}

// POST { endpoint, keys: { p256dh, auth } } — this phone/computer gets the
// back office push alerts (TDIS, 2026-12-23). Signed-in, approved staff only.
export async function POST(req: Request) {
  try {
    const staff = await requireStaff(req);
    const body = (await req.json().catch(() => ({}))) as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
    const endpoint = body.endpoint;
    const p256dh = body.keys?.p256dh;
    const auth = body.keys?.auth;
    if (!endpoint?.startsWith("https://") || !p256dh || !auth) return Response.json({ error: "a push subscription is required" }, { status: 400 });
    const staffName = [staff.firstName, staff.lastName].filter(Boolean).join(" ") || null;
    const userAgent = req.headers.get("user-agent")?.slice(0, 300) ?? null;
    await prisma.pushSubscription.upsert({
      where: { endpoint },
      update: { p256dh, auth, staffId: staff.id, staffName, userAgent, lastUsed: new Date() },
      create: { endpoint, p256dh, auth, staffId: staff.id, staffName, userAgent },
    });
    return Response.json({ ok: true });
  } catch (err) {
    return staffErrorResponse(err);
  }
}

// DELETE { endpoint } — this phone/computer stops getting them.
export async function DELETE(req: Request) {
  try {
    await requireStaff(req);
    const { endpoint } = (await req.json().catch(() => ({}))) as { endpoint?: string };
    if (endpoint) await prisma.pushSubscription.deleteMany({ where: { endpoint } });
    return Response.json({ ok: true });
  } catch (err) {
    return staffErrorResponse(err);
  }
}
