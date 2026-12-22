import { prisma } from "@/lib/prisma";
import { decryptSecret, encryptSecret } from "@/modules/airline-connectors/services/CredentialService";
import { UserCredentialRepository } from "@/modules/airline-connectors/storage/UserCredentialRepository";
import { STAFF_LOGIN_AIRLINES, STAFF_LOGIN_AIRLINE_NAMES, toStaffLoginAirline } from "@/modules/staff/airlineLogins";
import { requireStaff, staffErrorResponse } from "@/modules/staff/staffAuth";
import { isCraneAirline } from "@/modules/travel-assistant/booking/crane/cranePortals";
import { clearRefusedLogin, clearSignInAlert, forgetSignIn } from "@/modules/travel-assistant/booking/airpeace/sessionStore";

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
      return {
        airline,
        airlineName: STAFF_LOGIN_AIRLINE_NAMES[airline],
        saved: !!row,
        username,
        status: row?.connectionStatus ?? null,
        lastError: row?.lastTestError ?? null,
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
    await UserCredentialRepository.upsert(staff.id, airline, {
      encryptedUsername: encryptSecret(username),
      encryptedPassword: encryptSecret(password),
    });
    await UserCredentialRepository.setConnectionStatus(staff.id, airline, "CONFIGURED");
    // Air Peace, Aero, Ibom, Arik: the bot signs in afresh with this login on the next quote.
    if (isCraneAirline(airline)) {
      await forgetSignIn(airline);
      await clearSignInAlert(airline);
      await clearRefusedLogin(airline, username); // a new password: the bot may use this login again
    }
    console.log(`[staff] ${staff.email} saved a ${airline} login`);
    return Response.json({ ok: true });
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
