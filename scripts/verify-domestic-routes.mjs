// Refreshes src/modules/travel-assistant/routes/domesticRoutes.json from the
// airlines' own booking systems (domestic Nigerian routes only):
//   - Enugu Air, United Nigeria, XeJet, Rano Air: their VARS booking forms
//     (each origin's destination list = the routes they sell).
//   - ValueJet: its booking API's route list (with scheduled dates).
// Air Peace, Ibom Air, Aero, Arik and Overland have no route list we can
// read (Cloudflare-protected / none published): their records are kept as
// they are (unverified, from public sources) and searched as before.
//
// Usage (from the repo root):
//   node scripts/verify-domestic-routes.mjs            # bundled Chromium
//   PLAYWRIGHT_CHANNEL=msedge node scripts/verify-domestic-routes.mjs
// Then review the git diff (new routes are marked "review": "new").
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILE = path.join(ROOT, "src/modules/travel-assistant/routes/domesticRoutes.json");
const TODAY = new Date().toISOString().slice(0, 10);

// Nigerian airports (IATA). Only routes with both ends here are kept.
const NG_AIRPORTS = {
  ABV: "Abuja", ABB: "Asaba", AKR: "Akure", ANA: "Anambra", BCU: "Bauchi", BIA: "Yenagoa", BNI: "Benin City",
  CBQ: "Calabar", EKK: "Ekiti", ENU: "Enugu", GMO: "Gombe", GWI: "Ogun (Gateway)", IBA: "Ibadan", ILR: "Ilorin",
  JAL: "Jalingo", JOS: "Jos", KAD: "Kaduna", KAN: "Kano", LOS: "Lagos", MDI: "Makurdi", MIU: "Maiduguri", MXJ: "Minna",
  PHC: "Port Harcourt", QOW: "Owerri", QRW: "Warri", QUO: "Uyo", QUS: "Gusau", SKO: "Sokoto", YOL: "Yola", ZAR: "Zaria",
  DKA: "Katsina", LAG: "Lagos",
};

const VARS_SITES = {
  ENUGU: "https://booking.enuguairlines.ng/vars/public/CustomerPanels/requirementsBS.aspx",
  UNITED: "https://booking.flyunitednigeria.com/VARS/Public/CustomerPanels/requirementsBS.aspx",
  XEJET: "https://booking.xejet.com/VARS/public/CustomerPanels/requirementsBS.aspx",
  RANO: "https://customer3.videcom.com/RanoAir/VARS/Public/CustomerPanels/requirementsBS.aspx",
};
const VALUEJET_ROUTES = "https://api.flyvaluejet.com/ibe/routes";

async function varsRoutes(browser, url) {
  const page = await browser.newPage();
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.locator("#Origin option").first().waitFor({ state: "attached", timeout: 30000 });
    const origins = await page.locator("#Origin option").evaluateAll((o) => o.map((x) => x.value).filter(Boolean));
    const pairs = [];
    for (const from of origins) {
      await page.locator("#Origin").selectOption(from);
      await page.waitForTimeout(1500);
      const dests = await page.locator("#Destination option").evaluateAll((d) => d.map((x) => x.value).filter(Boolean));
      for (const to of dests) if (to !== from) pairs.push([from, to]);
    }
    if (pairs.length === 0) throw new Error("no routes read from the form");
    return pairs;
  } finally {
    await page.close();
  }
}

async function valueJetRoutes() {
  const res = await fetch(VALUEJET_ROUTES, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`ValueJet routes HTTP ${res.status}`);
  const data = (await res.json()).data ?? [];
  // A route with at most one scheduled date in the booking window is
  // treated as not operating (a placeholder, not a schedule).
  return data
    .filter((r) => r.status === "active" && Array.isArray(r.dates) && r.dates.length > 1)
    .map((r) => [r.from, r.to, r.dates.length]);
}

function merge(db, airline, pairs, source) {
  const domestic = pairs.filter(([o, d]) => NG_AIRPORTS[o] && NG_AIRPORTS[d]);
  const found = new Set(domestic.map(([o, d]) => `${o}-${d}`));
  const changes = { added: [], removed: [] };
  for (const r of db.routes.filter((r) => r.airline === airline)) {
    const key = `${r.origin}-${r.destination}`;
    if (found.has(key)) {
      if (r.status !== "active") changes.added.push(key);
      Object.assign(r, { status: "active", lastVerified: TODAY, source });
      if (r.review === "new" && r.firstSeen !== TODAY) delete r.review;
    } else if (r.status === "active") {
      Object.assign(r, { status: "inactive", lastVerified: TODAY, source, note: `No longer offered on the airline's booking system (checked ${TODAY}).` });
      changes.removed.push(key);
    }
  }
  for (const [o, d, days] of domestic) {
    if (db.routes.some((r) => r.airline === airline && r.origin === o && r.destination === d)) continue;
    db.routes.push({
      airline, origin: o, originAirport: NG_AIRPORTS[o], destination: d, destinationAirport: NG_AIRPORTS[d],
      status: "active", lastVerified: TODAY, source, review: "new", firstSeen: TODAY,
      ...(days ? { note: `${days} scheduled dates in the booking window` } : {}),
    });
    changes.added.push(`${o}-${d}`);
  }
  db.airlines[airline].lastVerified = TODAY;
  db.airlines[airline].routeListComplete = true;
  return changes;
}

const db = JSON.parse(readFileSync(FILE, "utf8"));
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
let failures = 0;
for (const [airline, url] of Object.entries(VARS_SITES)) {
  try {
    const changes = merge(db, airline, await varsRoutes(browser, url), `${airline} booking site (${new URL(url).host})`);
    console.log(`${airline}: +${changes.added.length} ${changes.added.join(" ")} / -${changes.removed.length} ${changes.removed.join(" ")}`);
  } catch (err) {
    failures++;
    console.error(`${airline}: NOT verified — ${err.message}. Its routes keep their old lastVerified date.`);
  }
}
await browser.close();
try {
  const changes = merge(db, "VALUEJET", await valueJetRoutes(), "ValueJet booking API (api.flyvaluejet.com/ibe/routes)");
  console.log(`VALUEJET: +${changes.added.length} ${changes.added.join(" ")} / -${changes.removed.length} ${changes.removed.join(" ")}`);
} catch (err) {
  failures++;
  console.error(`VALUEJET: NOT verified — ${err.message}`);
}

db.routes.sort((a, b) => a.airline.localeCompare(b.airline) || a.origin.localeCompare(b.origin) || a.destination.localeCompare(b.destination));
db.updatedAt = TODAY;
writeFileSync(FILE, JSON.stringify(db, null, 2) + "\n");
console.log(`Wrote ${db.routes.length} routes to ${path.relative(ROOT, FILE)}${failures ? ` (${failures} airline(s) not verified)` : ""}`);
process.exitCode = failures ? 1 : 0;
