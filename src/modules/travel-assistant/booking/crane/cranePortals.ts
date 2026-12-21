/**
 * Agent portals on the Crane platform the bot signs in to with a staff
 * member's saved login (airline connector page), in Microsoft Edge (TDIS,
 * 2026-12-21). Sign-in page: #USERNAME, #PASSWORD, a .login_button.
 */
export type CraneAirline = "AIRPEACE" | "AERO" | "IBOM" | "ARIK";

export interface CranePortal {
  airline: CraneAirline;
  name: string;
  host: string;
  /** app_config module the session and the "sign in again" alert are kept under. */
  configModule: string;
}

export const CRANE_PORTALS: Record<CraneAirline, CranePortal> = {
  AIRPEACE: { airline: "AIRPEACE", name: "Air Peace", host: "book-airpeace.crane.aero", configModule: "airpeace" },
  AERO: { airline: "AERO", name: "Aero Contractors", host: "flyaero.crane.aero", configModule: "aero" },
  IBOM: { airline: "IBOM", name: "Ibom Air", host: "book-ibomair.crane.aero", configModule: "ibom" },
  ARIK: { airline: "ARIK", name: "Arik Air", host: "arikair.crane.aero", configModule: "arik" },
};

export const CRANE_AIRLINES = Object.keys(CRANE_PORTALS) as CraneAirline[];

export function isCraneAirline(raw: unknown): raw is CraneAirline {
  return typeof raw === "string" && raw in CRANE_PORTALS;
}

export const portalUrl = (airline: CraneAirline, path = "") => `https://${CRANE_PORTALS[airline].host}/${path.replace(/^\//, "")}`;

/** Edge, as TDIS asked; CRANE_BROWSER_CHANNEL changes it ("chromium" = Playwright's own). */
export function craneBrowserChannel(): string | undefined {
  const raw = (process.env.CRANE_BROWSER_CHANNEL ?? process.env.AIRPEACE_BROWSER_CHANNEL ?? "msedge").trim();
  return raw && raw !== "chromium" ? raw : undefined;
}
