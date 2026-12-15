// Dashboard navigation (Part 16 of the spec). `phase` marks sections that
// arrive in a later implementation phase; they show a placeholder until then.
export interface NavItem {
  slug: string; // "" = overview
  label: string;
  phase: number;
  summary: string;
}

export const NAV: NavItem[] = [
  { slug: "", label: "Overview", phase: 1, summary: "Connection, bot state and today's activity." },
  { slug: "monitoring", label: "WhatsApp Monitoring", phase: 2, summary: "Connection history, uptime, disconnect reasons and delivery health." },
  { slug: "messaging", label: "Messaging Analytics", phase: 2, summary: "Daily, weekly, monthly and custom-range message counts, by hour and by type." },
  { slug: "customers", label: "Customer Rankings", phase: 2, summary: "Most and least active customers, with masked numbers and interaction history." },
  { slug: "groups", label: "Group Analytics", phase: 2, summary: "Groups the bot works in, ranked by activity and bot responses." },
  { slug: "extraction", label: "Document & Image Extraction", phase: 3, summary: "Passports, itineraries, handwritten names and PDFs: results, confidence and manual review." },
  { slug: "behaviour", label: "Behaviour Analysis", phase: 4, summary: "Learned normal activity and deviations from it." },
  { slug: "risk", label: "Risk & Alerts", phase: 4, summary: "Risk indicators, alert severity and alert lifecycle." },
  { slug: "controls", label: "Emergency Controls", phase: 1, summary: "Pause and resume the bot or individual workflows." },
  { slug: "recovery", label: "Recovery Monitoring", phase: 5, summary: "Health checks after a pause, RECOVERY READY and authorised resumption." },
  { slug: "logs", label: "Event Logs", phase: 6, summary: "Searchable history of messages, controls, extractions and admin actions." },
  { slug: "settings", label: "Settings", phase: 3, summary: "Editable reply templates now; thresholds, recovery conditions and data retention later." },
];

export const BASE_PATH = "/whatsapp-control";
export const hrefFor = (slug: string) => (slug ? `${BASE_PATH}/${slug}` : BASE_PATH);
