/**
 * An adult's date of birth when none was given: any day from 1980 to 1990, as
 * TDIS said (Air Peace 2026-12-22, Overland 2026-12-24). A date staff gave is
 * always used instead. Never for children or infants: their fare depends on it.
 */
export function adultBirthDate(random: () => number = Math.random): string {
  const from = Date.UTC(1980, 0, 1);
  const to = Date.UTC(1990, 11, 31);
  return new Date(from + Math.floor(random() * ((to - from) / 86_400_000 + 1)) * 86_400_000).toISOString().slice(0, 10);
}
