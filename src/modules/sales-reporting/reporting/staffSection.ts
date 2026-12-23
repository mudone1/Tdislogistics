/**
 * One staff member's part of a rendered report (ReportTextRenderer): the
 * heading, a blank line, then their name, amounts and total. Null when the
 * report has nothing for them.
 */
export function staffSection(reportText: string, staffName: string): string | null {
  const [header, ...sections] = reportText.replace(/\r\n/g, "\n").trim().split(/\n\s*\n/);
  const wanted = staffName.trim().toUpperCase();
  const mine = sections.filter((s) => s.trim().split("\n")[0].replace(/\*/g, "").trim().toUpperCase() === wanted);
  return mine.length ? [header.trim(), ...mine.map((s) => s.trim())].join("\n\n") : null;
}
