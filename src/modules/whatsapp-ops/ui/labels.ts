// Shared display labels and Lagos-time bucket formatting for analytics pages.
const TZ = "Africa/Lagos";

export const WORKFLOW_LABELS: Record<string, string> = {
  FLIGHT_SEARCH: "Flight search & quotes",
  BOOKING: "Booking",
  OCR: "Document & image extraction",
  BALANCE: "Balance",
  DEPOSIT: "Deposits",
  REPORTS: "Scheduled reports",
  HELP: "Help",
  GENERAL: "General replies",
  UNATTRIBUTED: "Not attributed",
};

export function bucketLabel(
  iso: string,
  bucket: "hour" | "day" | "month",
): string {
  const d = new Date(iso);
  if (bucket === "hour")
    return (
      new Intl.DateTimeFormat("en-GB", {
        timeZone: TZ,
        hour: "2-digit",
        hour12: false,
      }).format(d) + ":00"
    );
  if (bucket === "day")
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: TZ,
      day: "numeric",
      month: "short",
    }).format(d);
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    month: "short",
    year: "2-digit",
  }).format(d);
}

export function bucketTip(
  iso: string,
  bucket: "hour" | "day" | "month",
): string {
  const d = new Date(iso);
  if (bucket === "hour")
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: TZ,
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(d);
  if (bucket === "day")
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: TZ,
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(d);
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    month: "long",
    year: "numeric",
  }).format(d);
}

export function lagosShort(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}
