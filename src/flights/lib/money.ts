import { formatNaira as tdisFormatNaira } from "@/modules/travel-assistant/formatting/formatFlightResults";

// All money in the flight search is whole naira held as integers. Never floats.
export function toNaira(value: number): number {
  if (!Number.isFinite(value)) throw new Error(`Not a valid amount: ${value}`);
  return Math.round(value);
}

// The TDIS formatter (₦ and thousands separators), on a whole-naira amount.
export function formatNaira(amount: number): string {
  return tdisFormatNaira(toNaira(amount));
}

// Integer percentage of an integer amount, rounded to the nearest naira.
export function percentOf(amount: number, percent: number): number {
  return Math.round((toNaira(amount) * percent) / 100);
}
