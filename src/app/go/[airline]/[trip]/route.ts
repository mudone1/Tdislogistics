import { NextResponse } from "next/server";
import { airlineForShortCode, directBookingUrl } from "@/modules/travel-assistant/search/directBookingLinks";

// Short booking links used in WhatsApp quotes:
//   /go/ap/LOS-ABV-20261210  ->  Air Peace results page, Lagos to Abuja, 10 Dec 2026
// Codes: ap (Air Peace), ibom (Ibom Air), aero (Aero Contractors), arik (Arik Air).
export async function GET(_req: Request, context: { params: Promise<{ airline: string; trip: string }> }) {
  const { airline: code, trip } = await context.params;
  const airline = airlineForShortCode(code);
  const m = trip.toUpperCase().match(/^([A-Z]{3})-([A-Z]{3})-(\d{4})(\d{2})(\d{2})$/);
  if (!airline || !m) {
    return new NextResponse("This booking link isn't valid.", { status: 404 });
  }
  const [, origin, destination, y, mo, d] = m;
  return NextResponse.redirect(directBookingUrl(airline, origin, destination, `${y}-${mo}-${d}`), 302);
}
