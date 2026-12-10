// Minimal RFC 4180 CSV. Cells starting with = + - @ are prefixed with ' so
// spreadsheet apps don't run them as formulas (customer names are user input).
export function toCsv(
  header: string[],
  rows: (string | number | null | undefined)[][],
): string {
  const cell = (v: string | number | null | undefined) => {
    if (v == null) return "";
    let s = String(v);
    if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return (
    [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n"
  );
}
