import { bookingLoginsFor, toStaffLoginAirline } from "@/modules/staff/airlineLogins";
import { bookingDeskAuthorized, unauthorized } from "@/modules/booking-desk/internalAuth";

export const dynamic = "force-dynamic";

// GET ?airline=UNITED — staff with a saved login for that airline, by first
// name (no usernames or passwords leave the server).
export async function GET(req: Request) {
  if (!bookingDeskAuthorized(req)) return unauthorized();
  const airline = toStaffLoginAirline(new URL(req.url).searchParams.get("airline"));
  if (!airline) return Response.json({ error: "Unknown airline" }, { status: 400 });
  return Response.json({ logins: await bookingLoginsFor(airline) });
}
