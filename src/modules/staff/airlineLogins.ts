import type { AirlineKey } from "@prisma/client";
import { prisma } from "@/lib/prisma";

// The airlines the WhatsApp booking desk books on hold with a staff member's
// own login. Each has a book-on-hold automation on connector-service
// (BOOK_ON_HOLD_HANDLERS).
export const DESK_AIRLINES = ["UNITED", "UNITED_USF", "ENUGU", "RANO", "XEJET", "VALUEJET", "AIRPEACE", "AERO", "IBOM", "ARIK", "OVERLAND"] as const satisfies readonly AirlineKey[];
export type DeskAirline = (typeof DESK_AIRLINES)[number];

// The airlines staff can save their agent-portal login for (airline connector
// page): the desk's (Aero, Ibom and Arik book on hold since 2026-12-21).
// Overland books in a visible Edge window on a TDIS computer (scripts/overland-helper.ts), not on connector-service.
export const STAFF_LOGIN_AIRLINES = [...DESK_AIRLINES] as const satisfies readonly AirlineKey[];
export type StaffLoginAirline = (typeof STAFF_LOGIN_AIRLINES)[number];

export const STAFF_LOGIN_AIRLINE_NAMES: Record<StaffLoginAirline, string> = {
  UNITED: "United Nigeria",
  UNITED_USF: "United Nigeria (USF)",
  ENUGU: "Enugu Air",
  RANO: "Rano Air",
  XEJET: "XeJet",
  VALUEJET: "ValueJet",
  AIRPEACE: "Air Peace",
  AERO: "Aero Contractors",
  IBOM: "Ibom Air",
  ARIK: "Arik Air",
  OVERLAND: "Overland Airways",
};

const airlineKey = (raw: unknown) => (typeof raw === "string" ? raw.trim().toUpperCase().replace(/[\s-]/g, "") : "");

export function toStaffLoginAirline(raw: unknown): StaffLoginAirline | null {
  const key = airlineKey(raw);
  return (STAFF_LOGIN_AIRLINES as readonly string[]).includes(key) ? (key as StaffLoginAirline) : null;
}

/** An airline the booking desk books on hold, or null. */
export function toDeskAirline(raw: unknown): DeskAirline | null {
  const key = airlineKey(raw);
  return (DESK_AIRLINES as readonly string[]).includes(key) ? (key as DeskAirline) : null;
}

export interface BookingLoginOption {
  userId: string;
  name: string;
}

/**
 * Approved staff with a saved login for this airline, in a stable order,
 * labelled by first name (surname initial added when two share a name).
 */
export async function bookingLoginsFor(airline: StaffLoginAirline): Promise<BookingLoginOption[]> {
  const creds = await prisma.userAirlineCredential.findMany({ where: { airline }, select: { userId: true } });
  if (creds.length === 0) return [];
  const staff = await prisma.staffAccount.findMany({
    where: { id: { in: creds.map((c) => c.userId) }, status: "APPROVED" },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
  });
  const counts = new Map<string, number>();
  for (const s of staff) counts.set(s.firstName.toLowerCase(), (counts.get(s.firstName.toLowerCase()) ?? 0) + 1);
  return staff.map((s) => ({
    userId: s.id,
    name: (counts.get(s.firstName.toLowerCase()) ?? 0) > 1 ? `${s.firstName} ${s.lastName.charAt(0)}.` : s.firstName,
  }));
}
