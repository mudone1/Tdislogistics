import { timingSafeEqual } from "node:crypto";

// The WhatsApp bot's booking-desk calls carry the same internal key the
// website already shares with connector-service (CONNECTOR_SERVICE_API_KEY).
export function bookingDeskAuthorized(req: Request): boolean {
  const expected = process.env.CONNECTOR_SERVICE_API_KEY ?? "";
  const given = req.headers.get("x-internal-api-key") ?? "";
  if (!expected || given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

export const unauthorized = () => Response.json({ error: "Unauthorized" }, { status: 401 });
