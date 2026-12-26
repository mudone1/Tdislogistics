import { ageOn } from "@/modules/booking-desk/bookingRequest";
import { toDisplayDate } from "../deposits/lagosDate";

/**
 * The name read off a passport or ID, as the bot writes it back. A child's or
 * an infant's (under 12 today) has the date of birth after it, day first
 * (TDIS, 2026-12-26): "BELLO Amina 12/03/2024", the way a booking request
 * takes it, so the name can be copied straight into one. An adult's is the
 * name alone. A date in the future is a misreading and is left out.
 */
export function idReplyLine(name: string, dateOfBirth: string | null, today: string): string {
  if (!name || !dateOfBirth || dateOfBirth > today || ageOn(dateOfBirth, today) >= 12) return name;
  return `${name} ${toDisplayDate(dateOfBirth)}`;
}
