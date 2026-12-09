// All money in the flight search is whole naira held as integers. Never floats.
export function toNaira(value: number): number {
  if (!Number.isFinite(value)) throw new Error(`Not a valid amount: ${value}`);
  return Math.round(value);
}

export function formatNaira(amount: number): string {
  return `₦${toNaira(amount).toLocaleString("en-NG")}`;
}

// Integer percentage of an integer amount, rounded to the nearest naira.
export function percentOf(amount: number, percent: number): number {
  return Math.round((toNaira(amount) * percent) / 100);
}
