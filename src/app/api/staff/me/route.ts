import { prisma } from "@/lib/prisma";
import { cleanNamePart, isOwnerAdmin, requireSignedIn, signupOpen, staffErrorResponse, staffView } from "@/modules/staff/staffAuth";

export const dynamic = "force-dynamic";

// GET: the signed-in person's staff account (404 before sign-up finishes).
export async function GET(req: Request) {
  try {
    const user = await requireSignedIn(req);
    const account = await prisma.staffAccount.findUnique({ where: { id: user.userId } });
    if (!account) return Response.json({ error: "No staff account yet", signupOpen: signupOpen() }, { status: 404 });
    return Response.json({ staff: staffView(account) });
  } catch (err) {
    return staffErrorResponse(err);
  }
}

// POST { firstName, lastName }: create the staff account after Supabase
// sign-up. New accounts wait for admin approval (the owner is approved).
export async function POST(req: Request) {
  try {
    const user = await requireSignedIn(req);
    const existing = await prisma.staffAccount.findUnique({ where: { id: user.userId } });
    if (existing) return Response.json({ staff: staffView(existing) });
    if (!signupOpen() && !isOwnerAdmin(user.userId)) {
      return Response.json({ error: "Sign-up is closed. Ask an admin to add you." }, { status: 403 });
    }
    const body = (await req.json().catch(() => ({}))) as { firstName?: unknown; lastName?: unknown };
    const firstName = cleanNamePart(body.firstName);
    const lastName = cleanNamePart(body.lastName);
    if (!firstName || !lastName) return Response.json({ error: "First name and last name are required" }, { status: 400 });
    if (!user.email) return Response.json({ error: "This sign-in has no email address" }, { status: 400 });
    const owner = isOwnerAdmin(user.userId);
    const account = await prisma.staffAccount.create({
      data: {
        id: user.userId,
        email: user.email.toLowerCase(),
        firstName,
        lastName,
        status: owner ? "APPROVED" : "PENDING",
        isAdmin: owner,
        approvedAt: owner ? new Date() : null,
        approvedBy: owner ? "owner" : null,
      },
    });
    return Response.json({ staff: staffView(account) }, { status: 201 });
  } catch (err) {
    return staffErrorResponse(err);
  }
}
