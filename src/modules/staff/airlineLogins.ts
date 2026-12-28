import { prisma } from "@/lib/prisma";
import type { StaffLoginAirline } from "./airlineNames";

export * from "./airlineNames";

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
