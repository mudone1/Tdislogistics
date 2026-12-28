import { prisma } from "@/lib/prisma";
import { decryptSecret } from "@/modules/airline-connectors/services/CredentialService";
import { shownStatus } from "@/modules/airline-connectors/services/loginCheck";
import { STAFF_LOGIN_AIRLINES, STAFF_LOGIN_AIRLINE_NAMES, toStaffLoginAirline } from "@/modules/staff/airlineLogins";
import { requireStaff, staffErrorResponse } from "@/modules/staff/staffAuth";
import { saveStaffLogin } from "@/modules/staff/saveLogin";

export const dynamic = "force-dynamic";

// The signed-in staff member's own airline logins. Passwords are stored
// encrypted and never sent back; only the username is shown.

export async function GET(req: Request) {
  try {
    const staff = await requireStaff(req);
    const saved = await prisma.userAirlineCredential.findMany({ where: { userId: staff.id } });
    const logins = STAFF_LOGIN_AIRLINES.map((airline) => {
      const row = saved.find((s) => s.airline === airline);
      let username: string | null = null;
      if (row) {
        try {
          username = decryptSecret(row.encryptedUsername);
        } catch {
          username = "(saved)";
        }
      }
      const shown = row ? shownStatus(row, STAFF_LOGIN_AIRLINE_NAMES[airline]) : null;
      return {
        airline,
        airlineName: STAFF_LOGIN_AIRLINE_NAMES[airline],
        saved: !!row,
        username,
        status: shown?.status ?? null,
        lastError: shown?.note ?? null,
        updatedAt: row?.updatedAt ?? null,
      };
    });
    return Response.json({ name: staff.firstName, logins });
  } catch (err) {
    return staffErrorResponse(err);
  }
}

// POST { airline, username, password }
export async function POST(req: Request) {
  try {
    const staff = await requireStaff(req);
    const body = (await req.json().catch(() => ({}))) as { airline?: unknown; username?: unknown; password?: unknown };
    const airline = toStaffLoginAirline(body.airline);
    const username = typeof body.username === "string" ? body.username.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!airline) return Response.json({ error: `Choose one of: ${Object.values(STAFF_LOGIN_AIRLINE_NAMES).join(", ")}` }, { status: 400 });
    if (!username || !password) return Response.json({ error: "Username and password are both required" }, { status: 400 });
    const { checking } = await saveStaffLogin(staff.id, airline, username, password);
    console.log(`[staff] ${staff.email} saved a ${airline} login`);
    return Response.json({ ok: true, checking });
  } catch (err) {
    return staffErrorResponse(err);
  }
}

// DELETE ?airline=UNITED
export async function DELETE(req: Request) {
  try {
    const staff = await requireStaff(req);
    const airline = toStaffLoginAirline(new URL(req.url).searchParams.get("airline"));
    if (!airline) return Response.json({ error: "Unknown airline" }, { status: 400 });
    await prisma.userAirlineCredential.deleteMany({ where: { userId: staff.id, airline } });
    return Response.json({ ok: true });
  } catch (err) {
    return staffErrorResponse(err);
  }
}
