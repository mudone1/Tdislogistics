import type { StaffAccount } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { bearerToken, opsAuthConfigFromEnv, OpsAuthError, verifySupabaseToken } from "@/modules/whatsapp-ops/auth/opsAuth";

// Server-side identity for the back-office dashboard. Staff sign in with
// Supabase Auth in the browser; every staff API call carries the Supabase
// access token, verified here, then matched to a staff_accounts row.
//
// Admins: staff rows with isAdmin, plus every id in OPS_ADMIN_USER_IDS (so
// the owner is an admin from the first sign-up, with nobody to approve them).

export class StaffAuthError extends Error {
  constructor(
    public readonly status: 401 | 403 | 404 | 500,
    message: string
  ) {
    super(message);
  }
}

export interface SignedInUser {
  userId: string;
  email: string | null;
}

export function isOwnerAdmin(userId: string): boolean {
  return (process.env.OPS_ADMIN_USER_IDS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .includes(userId.toLowerCase());
}

/** Sign-up is open until STAFF_SIGNUP_OPEN=false. */
export function signupOpen(): boolean {
  return (process.env.STAFF_SIGNUP_OPEN ?? "true").trim().toLowerCase() !== "false";
}

export async function requireSignedIn(req: Request): Promise<SignedInUser> {
  const token = bearerToken(req);
  if (!token) throw new StaffAuthError(401, "Sign in required");
  try {
    return await verifySupabaseToken(token, opsAuthConfigFromEnv());
  } catch (err) {
    if (err instanceof OpsAuthError) throw new StaffAuthError(err.status === 403 ? 403 : err.status === 500 ? 500 : 401, err.message);
    throw err;
  }
}

export type StaffView = Pick<StaffAccount, "id" | "email" | "firstName" | "lastName" | "status"> & { isAdmin: boolean };

export function staffView(account: StaffAccount): StaffView {
  return {
    id: account.id,
    email: account.email,
    firstName: account.firstName,
    lastName: account.lastName,
    status: account.status,
    isAdmin: account.isAdmin || isOwnerAdmin(account.id),
  };
}

/**
 * The signed-in person's staff row. A Supabase login that was deleted and
 * made again under the same email gets a new user id: the staff row with that
 * email is moved to the new id, keeping its approval (Supabase only signs in
 * confirmed emails, so the person owns the address).
 */
export async function findStaffFor(user: SignedInUser): Promise<StaffAccount | null> {
  const byId = await prisma.staffAccount.findUnique({ where: { id: user.userId } });
  if (byId || !user.email) return byId;
  const byEmail = await prisma.staffAccount.findUnique({ where: { email: user.email.toLowerCase() } });
  if (!byEmail) return null;
  console.warn(`[staff] ${byEmail.email}: login re-created, staff row moved from ${byEmail.id} to ${user.userId}`);
  return prisma.staffAccount.update({ where: { id: byEmail.id }, data: { id: user.userId } });
}

/** An approved staff member (owner admins count as approved). */
export async function requireStaff(req: Request, opts: { admin?: boolean } = {}): Promise<StaffView> {
  const user = await requireSignedIn(req);
  const account = await findStaffFor(user);
  if (!account) throw new StaffAuthError(404, "No staff account yet — finish signing up");
  const view = staffView(account);
  const approved = view.status === "APPROVED" || isOwnerAdmin(view.id);
  if (!approved) throw new StaffAuthError(403, "Your account is waiting for admin approval");
  if (opts.admin && !view.isAdmin) throw new StaffAuthError(403, "Admin access required");
  return view;
}

export function staffErrorResponse(err: unknown): Response {
  if (err instanceof StaffAuthError) return Response.json({ error: err.message }, { status: err.status });
  console.error("[staff] unexpected error:", err);
  return Response.json({ error: "Internal error" }, { status: 500 });
}

/** Trims and capitalises a name part: "  florence " -> "Florence". */
export function cleanNamePart(raw: unknown): string {
  const s = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ").slice(0, 60) : "";
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : "";
}
