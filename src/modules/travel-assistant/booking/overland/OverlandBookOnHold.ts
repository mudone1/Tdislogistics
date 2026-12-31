import type { BrowserContext, Locator, Page } from "playwright";
import type { BookingStage } from "@prisma/client";
import { CHOOSE_TAG, NONE_TAG, cheapestFare, holdUntil, localPhone, parsePrice, pickFlight, readBookingPage, resultsUrl, siteTitle, type FlightChoices, type OverlandBooking, type SeenFlight, HOLD_CODE, paysSomething } from "./overlandRules";
import { CHECK_LIMIT_MS, type CheckKind, type CheckOutcome } from "./overlandVerification";
import { HOLD_UNCLEAR } from "./overlandHelperState";
import { QuoteStopped } from "./overlandQuote";

// Overland Airways, booking on hold (TDIS, 2026-12-24, from the user's
// recording): Agent Login → flight results → cheapest open fare → CONTINUE →
// passenger details → itinerary → "Hold my booking" → the booking page.
//
// Runs in a visible, openly automated Edge window on a TDIS computer. When
// Overland shows its own security check ("Additional security check"), the bot
// touches nothing: a TDIS operator completes it in that window, and the
// booking carries on from the step it was on. The pass is used for this one
// booking and never kept.
//
// Only the free hold is ever chosen. "Pay from deposit", Paystack and
// Interswitch are never ticked, and the last button is pressed only while the
// hold is the ticked option.

const HOME = "https://www.overlandairways.com/";

export interface OverlandHooks {
  log(step: string): Promise<void>;
  stage(stage: BookingStage): Promise<void>;
  /** The security check opened: the booking waits, its window stays open. */
  checkOpened(kind: CheckKind, where: string): Promise<void>;
  checkClosed(outcome: CheckOutcome): Promise<void>;
  /** After a check: the page expected is there, the booking goes on. */
  resumed(where: string): Promise<void>;
  /** A step Overland's site has confirmed. */
  confirmed(step: string): Promise<void>;
  /** Throws when the booking was cancelled; called between steps. */
  stillWanted(): Promise<void>;
  /** Written down before the hold is sent. */
  holdPressed(): Promise<void>;
}

export interface OverlandHold {
  pnr: string;
  holdExpiresAt: string | null;
  totalPayable: number;
  flights: Buffer; // booking ref, status and flights
  travellers: Buffer; // traveller details
}

/** Overland signed the bot out before anything was held: safe to start again. */
export class OverlandSignedOutError extends Error {}

/**
 * What stands in the way, if anything: a check a person can complete (by its
 * kind), or "blocked", when the site refuses the connection and offers no check.
 */
export async function classifyCheck(page: Page): Promise<CheckKind | "blocked" | null> {
  const imperva = (await page.locator("iframe[src*='_Incapsula_Resource']").count().catch(() => 0)) > 0;
  const words = (await Promise.all(page.frames().map((f) => f.evaluate(() => (document.body?.innerText ?? "").slice(0, 3000)).catch(() => "")))).join("\n");
  if ((await page.locator("iframe[src*='hcaptcha']").count().catch(() => 0)) > 0 || page.frames().some((f) => /hcaptcha\.com/i.test(f.url()))) return "hcaptcha";
  if (await page.locator("iframe[src*='recaptcha'][src*='bframe']").first().isVisible().catch(() => false)) return "recaptcha";
  if (/Additional security check is required/i.test(words)) return "imperva";
  if (/Request unsuccessful\. Incapsula incident|Access denied[\s\S]{0,200}(?:Error 1\d|Imperva|Incapsula)/i.test(words)) return "blocked";
  return imperva ? "imperva" : null;
}

export const securityCheckShown = async (page: Page): Promise<boolean> => (await classifyCheck(page)) !== null;

const visibleText = (page: Page, re: RegExp): Locator => page.getByText(re).filter({ visible: true }).first();
const signedInLink = (page: Page) => visibleText(page, /^\s*Log off\s*$/i);

/** Waits for a page state. A security check met on the way waits for the operator, on top of the time allowed. */
async function arrive(page: Page, where: string, ready: () => Promise<boolean>, ms: number, hooks: OverlandHooks): Promise<"ready" | "no" | "after-check"> {
  let deadline = Date.now() + ms;
  let checked = false;
  while (Date.now() < deadline) {
    let kind = await classifyCheck(page);
    if (kind === "blocked") {
      // Often only for a moment while the page loads: looked at twice.
      await page.waitForTimeout(3_000);
      kind = await classifyCheck(page);
      if (kind === "blocked") throw new Error("Overland's website refused the connection and offered no check to complete. This is not about the flight or the passenger; try again later or book by hand");
    }
    if (kind) {
      checked = true;
      const since = Date.now();
      await hooks.log(`${kind} check at ${where}: waiting for a person`);
      await hooks.checkOpened(kind, where);
      await page.bringToFront().catch(() => {});
      let clear = 0;
      while (clear < 2) {
        if (Date.now() - since > CHECK_LIMIT_MS) {
          await hooks.checkClosed("expired");
          await hooks.log("security check not completed in 20 minutes");
          throw new Error("Overland's security check wasn't completed in 20 minutes, so the booking was closed. Send \"reset\" to start it again with the same details");
        }
        await page.waitForTimeout(2_000);
        await hooks.stillWanted();
        clear = (await securityCheckShown(page)) ? 0 : clear + 1; // gone twice in a row: really over
      }
      await hooks.checkClosed("completed");
      await hooks.log(`security check completed at ${where} after ${Math.round((Date.now() - since) / 1000)}s`);
      // The page either comes back soon or was swallowed by the check; after a hold it gets the full time.
      deadline = Date.now() + (ms > 60_000 ? ms : Math.min(ms, 15_000));
    }
    if (await ready().catch(() => false)) {
      if (checked) await hooks.resumed(where);
      return "ready";
    }
    await page.waitForTimeout(500);
  }
  return checked ? "after-check" : "no";
}

/** What an open notice on the page says, for the staff. */
async function noticeText(page: Page): Promise<string> {
  const all = await page.locator(".userPop_formTitle:visible, .userPop_formError:visible, .successPopMsg:visible, .passengersDetails_error:visible").allInnerTexts().catch(() => []);
  return [...new Set(all.map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean))].join("; ").slice(0, 200);
}

/**
 * The two boxes above the payment options. The second opens Overland's "Ticket
 * Terms and Conditions" pop-up; its OK is what ticks the box and closes it.
 */
async function acceptTerms(page: Page): Promise<void> {
  const rules = page.locator("#rules");
  const terms = page.locator("#iti_cancellation");
  // Pressed as the input itself: the words beside it are links.
  if ((await rules.count()) && !(await rules.isChecked())) await rules.evaluate((el) => (el as HTMLInputElement).click());
  if ((await terms.count()) && !(await terms.isChecked())) {
    const popup = page.locator("#cancelation_pop");
    const covered = page.locator("#overlay[aria-hidden=false]");
    await terms.evaluate((el) => (el as HTMLInputElement).click());
    await covered.waitFor({ state: "attached", timeout: 8_000 }).catch(() => {});
    await page.waitForTimeout(600); // OK works only once the pop-up has finished opening
    await popup.locator(".userPop_submit input").click({ timeout: 8_000 }).catch(() => {});
    for (let i = 0; i < 20 && !((await terms.isChecked()) && !(await covered.count())); i++) await page.waitForTimeout(250);
    if (await covered.count()) await fail(page, "Overland's terms pop-up didn't close, so nothing was held");
  }
  if (((await rules.count()) && !(await rules.isChecked())) || ((await terms.count()) && !(await terms.isChecked()))) throw new Error("Overland's terms boxes couldn't be ticked, so nothing was held");
}

async function fail(page: Page, what: string): Promise<never> {
  const said = await noticeText(page);
  throw new Error(said ? `${what} (Overland says: ${said})` : what);
}

async function signIn(page: Page, login: { username: string; password: string }, hooks: OverlandHooks, again = false): Promise<void> {
  await page.goto(HOME, { waitUntil: "domcontentloaded", timeout: 45_000 });
  const button = page.locator("#agentLogin");
  if ((await arrive(page, "the home page", () => button.isVisible(), 20_000, hooks)) !== "ready") await fail(page, "Overland's site didn't open");
  await page.waitForTimeout(2_000);
  await page.locator("#cookieBanner").getByText(/^\s*Reject All\s*$/i).first().click({ timeout: 4_000 }).catch(() => {});
  await button.click({ timeout: 15_000 });
  await page.locator("input[name=userPop02Email]").fill(login.username.trim(), { timeout: 15_000 });
  await page.locator("input[name=userPop02Password]").fill(login.password.trim());
  await page.locator(".userPop_submit").filter({ has: page.locator("input[name=agentLogin]") }).click({ timeout: 15_000 });
  const got = await arrive(page, "the sign-in", () => signedInLink(page).isVisible(), 30_000, hooks);
  // The check swallowed the sign-in: once more, in the same window.
  if (got === "after-check" && !again) return signIn(page, login, hooks, true);
  if (got !== "ready") await fail(page, "Overland's agent sign-in didn't finish");
  await hooks.log("signed in");
  await hooks.confirmed("signed in");
}

const listOf = (page: Page, leg: "outbound" | "return") => page.locator(leg === "outbound" ? "#outboundFlightListContainer" : "#inboundFlightListContainer");

async function seenFlights(page: Page, leg: "outbound" | "return"): Promise<SeenFlight[]> {
  const raw = await listOf(page, leg).locator(".flightHolder").evaluateAll((holders) =>
    holders.map((h) => ({
      time: h.querySelector(".flightItem_titleTime strong")?.textContent ?? "",
      number: h.querySelector(".flightItem_titleRight strong")?.textContent ?? "",
      fares: Array.from(h.querySelectorAll("li.flight-class__box[data-bookable='true']")).map((f) => ({
        name: f.getAttribute("data-classname") ?? "",
        id: f.getAttribute("data-fareid") ?? "",
        price: f.querySelector(".btn-class")?.textContent ?? "",
      })),
    }))
  );
  return raw.flatMap((f) => {
    const time = /(\d{1,2}):(\d{2})/.exec(f.time);
    if (!time) return [];
    return [{
      departureTime: `${time[1]!.padStart(2, "0")}:${time[2]}`,
      number: /OF\s*\d+/i.exec(f.number)?.[0].replace(/\s/g, "").toUpperCase() ?? "",
      fares: f.fares.flatMap((x) => { const price = parsePrice(x.price); return price && x.id ? [{ name: x.name, id: x.id, price }] : []; }),
    }];
  });
}

/** Picks the asked flight's cheapest fare; tells the group what there is when it can't. */
async function chooseFare(page: Page, leg: "outbound" | "return", b: OverlandBooking, hooks: OverlandHooks, full: Set<string>): Promise<{ fareId: string; flight: SeenFlight; price: number }> {
  const time = leg === "outbound" ? b.time : b.returnTime;
  const cabin = (leg === "return" ? b.returnCabin : null) ?? b.cabin;
  // Fares Overland lists as open but refused as fully booked are left out.
  const flights = (await seenFlights(page, leg)).map((f) => ({ ...f, fares: f.fares.filter((x) => !full.has(x.id)) }));
  const none = (why: string) => new Error(`${NONE_TAG}${JSON.stringify({ leg, why })}`);
  if (flights.length === 0) throw none("no flights");
  const alone = b.passengers.length === 1;
  const naira = (n: number) => `₦${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  const picked = pickFlight(flights, time);
  const fare = picked && cheapestFare(picked, cabin);
  if (picked && fare) {
    const holder = listOf(page, leg).locator(".flightHolder").filter({ has: page.locator(`li.flight-class__box[data-fareid="${fare.id}"]`) }).first();
    const button = holder.locator(`li.flight-class__box[data-fareid="${fare.id}"][data-bookable='true'] .btn-class`).first();
    if (!(await button.isVisible().catch(() => false))) await holder.locator(".js-flightItem_titleBtn__btn").first().click({ timeout: 10_000 });
    await button.click({ timeout: 15_000 });
    await hooks.log(`${leg}: ${picked.number} ${picked.departureTime}, ${fare.name}, ${fare.price}`);
    return { fareId: fare.id, flight: picked, price: fare.price };
  }
  const open = flights.map((f) => ({ f, fare: cheapestFare(f, cabin) })).filter((x) => x.fare);
  if (open.length > 0) {
    const choices: FlightChoices = { leg, asked: time, flights: open.map(({ f, fare }) => ({ departureTime: f.departureTime, price: alone ? naira(fare!.price) : null })) };
    throw new Error(CHOOSE_TAG + JSON.stringify(choices));
  }
  const other = flights.flatMap((f) => { const o = cheapestFare(f, cabin === "ECONOMY" ? "PREMIUM" : "ECONOMY"); return o ? [`${o.name} is open on the ${f.departureTime}${alone ? ` at ${naira(o.price)}` : ""}`] : []; });
  throw none(other.length ? `sold out; ${other.join(", ")}` : "sold out");
}

/** The cart at the top of the page, the whole party's price. */
async function cartTotal(page: Page): Promise<number | null> {
  const text = await page.evaluate(() => {
    const el = Array.from(document.querySelectorAll("a,button,div")).filter((e) => /open\s*cart/i.test(e.textContent ?? "") && (e as HTMLElement).offsetParent && /\d/.test(e.textContent ?? "")).sort((a, b) => (a.textContent ?? "").length - (b.textContent ?? "").length)[0];
    return el?.textContent ?? "";
  });
  return parsePrice(text);
}

async function pickDate(row: Locator, iso: string): Promise<void> {
  const [y, m, d] = iso.split("-").map(Number);
  await row.locator("select[class*=datepicker_day]").selectOption(String(d));
  await row.locator("select[class*=datepicker_month]").selectOption(String(m));
  await row.locator("select[class*=datepicker_year]").selectOption(String(y));
}

/** Nationality Nigeria and the NIN's last 6 digits, asked of every passenger since December 2026. */
async function fillIdentity(page: Page, n: number, p: OverlandBooking["passengers"][number]): Promise<void> {
  const country = page.locator(`#country_${n} select`);
  if (await country.isVisible()) await country.selectOption({ label: "Nigeria" });
  const kind = page.locator(`#documenttype_${n} select`);
  if (await kind.isVisible()) await kind.selectOption({ label: "NIN" });
  const number = page.locator(`#documentnumber_${n} input[type=text]`);
  if (!(await number.isVisible())) return;
  if (!p.nin) throw new Error(`Overland asks for the last 6 digits of ${p.firstName} ${p.lastName}'s NIN. Please send the request again with it`);
  await number.fill(p.nin);
}

export async function fillPassengers(page: Page, b: OverlandBooking): Promise<void> {
  const phone = localPhone(b.phone);
  if (!phone) throw new Error(`Overland needs a Nigerian phone number; "${b.phone}" isn't one`);
  for (let i = 0; i < b.passengers.length; i++) {
    const p = b.passengers[i]!;
    const n = i + 1;
    const form = page.locator(`#passengersDetails_form_${n}`);
    // The form's own order must be ours: adults, children, infants.
    const kind = await page.locator(".passengersDetails_section").filter({ has: form }).locator(".passengersDetails_titleName span").first().innerText();
    if (!new RegExp(p.type, "i").test(kind)) throw new Error(`Overland's form asks for "${kind}" where ${p.firstName} ${p.lastName} (${p.type.toLowerCase()}) should go`);
    if (p.type === "ADULT") await form.locator(`#title_${n} select`).selectOption({ label: siteTitle(p.title) ?? "Mr." });
    await form.locator(`#firstname_${n} input[type=text]`).fill(p.firstName);
    await form.locator(`#lastname_${n} input[type=text]`).fill(p.lastName);
    await pickDate(form.locator(`#birthday_${n}`), p.dateOfBirth);
    if (p.type !== "INFANT") {
      await form.locator(`#phone_${n} input[type=tel]`).fill(phone);
      await form.locator(`#email_${n} input[type=email]`).fill(b.email);
    }
    await fillIdentity(page, n, p);
  }
  // Each infant on an adult's lap: the first on the first adult, and so on.
  const adults = b.passengers.filter((p) => p.type === "ADULT").length;
  let lap = 0;
  for (let i = 0; i < b.passengers.length; i++) {
    if (b.passengers[i]!.type !== "INFANT") continue;
    const select = page.locator(`#AdultCarrying_${i + 1} select`);
    // The list fills in once the adults' names are typed.
    await page.locator(`#lastname_1 input[type=text]`).press("Tab");
    await page.waitForTimeout(500);
    const values = (await select.locator("option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))).filter((v) => v && v !== "0");
    if (values.length === 0) throw new Error("Overland's form didn't offer an adult to carry the infant");
    await select.selectOption(values[Math.min(lap++, adults - 1, values.length - 1)]!);
  }
  // Read back: what the form holds must be what was asked.
  for (let i = 0; i < b.passengers.length; i++) {
    const p = b.passengers[i]!;
    const held = [await page.locator(`#firstname_${i + 1} input[type=text]`).inputValue(), await page.locator(`#lastname_${i + 1} input[type=text]`).inputValue()];
    if (held[0] !== p.firstName || held[1] !== p.lastName) throw new Error(`The passenger form changed ${p.firstName} ${p.lastName} to ${held.join(" ")}`);
    const number = page.locator(`#documentnumber_${i + 1} input[type=text]`);
    if (p.nin && (await number.isVisible()) && (await number.inputValue()) !== p.nin) throw new Error(`Overland's form didn't keep ${p.firstName} ${p.lastName}'s NIN`);
  }
}

/** The label of the ticked payment option, and how many are ticked. */
/** The codes of every payment option ticked. Overland draws them round, but they are tick boxes. */
async function tickedPayment(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const ticked = Array.from(document.querySelectorAll<HTMLInputElement>("#psps input[data-terminalid]")).filter((i) => i.checked).map((i) => i.getAttribute("data-terminalid")!);
    const hold = document.querySelector("#hmb");
    return hold?.classList.contains("hmbFeeOption") || hold?.classList.contains("hmbNoPaymentNeedTitle") ? [...ticked, "paid hold"] : ticked;
  });
}

async function pictureBetween(page: Page, from: RegExp, to: RegExp | null, fallback: number): Promise<Buffer> {
  const y = await page.evaluate(({ from, to }) => {
    // The site's bar follows the page down and would cover the picture.
    document.querySelectorAll<HTMLElement>("body *").forEach((e) => { if (/fixed|sticky/.test(getComputedStyle(e).position)) e.style.setProperty("display", "none", "important"); });
    window.scrollTo(0, 0);
    const top = (src: string) => {
      const re = new RegExp(src, "i");
      const el = Array.from(document.querySelectorAll<HTMLElement>("body *")).filter((e) => e.offsetParent && re.test((e.textContent ?? "").replace(/\s+/g, " ").trim())).sort((a, b) => (a.textContent ?? "").length - (b.textContent ?? "").length)[0];
      return el ? el.getBoundingClientRect().top + window.scrollY : null;
    };
    return { from: top(from), to: to ? top(to) : null, end: document.documentElement.scrollHeight };
  }, { from: from.source, to: to?.source ?? null });
  const start = Math.max(0, (y.from ?? 0) - 30);
  const end = y.to && y.to > start ? y.to - 10 : Math.min(y.end, start + fallback);
  return page.screenshot({ fullPage: true, clip: { x: 0, y: start, width: page.viewportSize()!.width, height: Math.max(120, end - start) } });
}
/** The day's flights for a quote: signs in and reads the list; nothing is pressed after that. */
export async function readOverlandFlights(context: BrowserContext, login: { username: string; password: string }, q: { origin: string; destination: string; date: string }, log: (step: string) => Promise<void>): Promise<SeenFlight[]> {
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const nothing = async () => {};
  const hooks: OverlandHooks = {
    log, stage: nothing, checkClosed: nothing, resumed: nothing, confirmed: nothing, stillWanted: nothing, holdPressed: nothing,
    // A quote never waits at the check, and never touches it.
    checkOpened: async (kind) => { throw new QuoteStopped(`Overland showed its security check (${kind})`); },
  };
  try {
    await signIn(page, login, hooks);
    await page.goto(resultsUrl({ ...q, returnDate: null, passengers: [{ type: "ADULT" }] as OverlandBooking["passengers"] }), { waitUntil: "domcontentloaded", timeout: 45_000 });
    const noFlights = () => visibleText(page, /can not find any seats|there are no flights|no seats available/i).isVisible();
    const shown = async () => (await listOf(page, "outbound").locator(".flightHolder").first().isVisible()) || (await noFlights());
    if ((await arrive(page, "the flight list", shown, 25_000, hooks)) !== "ready") throw new Error("Overland's flight list didn't open");
    await page.waitForTimeout(1_500);
    const flights = await seenFlights(page, "outbound");
    if (flights.length === 0 && !(await noFlights())) throw new Error("Overland's flight list couldn't be read");
    return flights;
  } catch (err) {
    if (err instanceof Error && /refused the connection/.test(err.message)) throw new QuoteStopped(err.message);
    throw err;
  }
}

export interface OverlandOptions {
  /** Look only: stop with the passenger form filled in, nothing sent. */
  stopAtPassengers?: boolean;
}

export async function bookOverlandOnHold(context: BrowserContext, login: { username: string; password: string }, b: OverlandBooking, hooks: OverlandHooks, options: OverlandOptions = {}): Promise<OverlandHold | null> {
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  // A payment site must never open from here.
  await page.route(/paystack|interswitch|quickteller/i, (route) => (route.request().isNavigationRequest() && route.request().frame() === page.mainFrame() ? route.abort() : route.continue()));

  // Nor may Overland's own site be told to pay: only the free hold gets out, and only once.
  let sent = 0;
  let blocked = false;
  await page.route(/\/controllers\/itinerary\//i, (route) => {
    const r = route.request();
    const isProcess = /(?:[?&]|^)action=process(?:&|$)/.test(r.url()) || /(?:^|&)action=process(?:&|$)/.test(r.postData() ?? "");
    if (!isProcess) return route.fallback();
    if (paysSomething(r.url(), r.postData()) || sent > 0) { blocked = true; return route.abort(); }
    sent++;
    return route.fallback();
  });

  await hooks.stage("SEARCHING");
  await signIn(page, login, hooks);
  await hooks.stillWanted();

  // --- Flights ---
  const outbound = listOf(page, "outbound");
  const resultsShown = async () => (await outbound.locator(".flightHolder").first().isVisible()) || (await visibleText(page, /can not find any seats|there are no flights|no seats available/i).isVisible());
  // The box around the fields has no height of its own, so a field is looked for.
  const form = page.locator("#firstname_1 input[type=text]");
  const refused = () => /noFlight=true/i.test(page.url());
  const full = new Set<string>();
  let picked: Awaited<ReturnType<typeof chooseFare>>[] = [];
  let expected = 0;
  for (let round = 1; ; round++) {
    let results: "ready" | "no" | "after-check" = "no";
    // A check can swallow the page asked for: it is asked for again (nothing is chosen yet).
    for (let i = 0; i < 2 && results !== "ready"; i++) {
      await page.goto(resultsUrl(b), { waitUntil: "domcontentloaded", timeout: 45_000 });
      results = await arrive(page, "the flight list", resultsShown, 25_000, hooks);
    }
    if (results !== "ready") throw new Error(`${NONE_TAG}${JSON.stringify({ leg: "outbound", why: "no flights" })}`);
    await page.waitForTimeout(1_500);
    if (!(await signedInLink(page).isVisible())) throw new OverlandSignedOutError("Overland signed the bot out");
    picked = [await chooseFare(page, "outbound", b, hooks, full)];
    if (b.returnDate) {
      if ((await arrive(page, "the return flight list", () => listOf(page, "return").isVisible(), 20_000, hooks)) !== "ready") await fail(page, "Overland's return flights didn't open");
      await page.waitForTimeout(1_500);
      picked.push(await chooseFare(page, "return", b, hooks, full));
    }
    await hooks.stage("FLIGHT_FOUND");
    expected = picked.reduce((sum, p) => sum + p.price, 0);
    const cartRight = async () => Math.abs(((await cartTotal(page)) ?? -1) - expected) < 5;
    if ((await arrive(page, "the cart", cartRight, 15_000, hooks)) !== "ready") await fail(page, `Overland's cart shows ${(await cartTotal(page)) ?? "nothing"}, not the fare picked (${expected})`);
    await hooks.stillWanted();

    // --- Extras, passed without adding any ---
    await page.locator("#fr_continue_btn").click();
    let step = await arrive(page, "the passenger form", async () => refused() || (await form.isVisible()) || /extras/i.test(new URL(page.url()).pathname), 30_000, hooks);
    if (step === "ready" && !refused() && !(await form.isVisible())) {
      await visibleText(page, /^\s*continue\s*$/i).click();
      step = await arrive(page, "the passenger form", async () => refused() || (await form.isVisible()), 30_000, hooks);
    }
    if (refused()) {
      // Listed as open, but no longer: the next cheapest one. On a return trip
      // Overland doesn't say which way is full, so staff decide.
      await hooks.log("Overland says that fare is fully booked");
      if (b.returnDate) await fail(page, "One of the two flights is fully booked at the cheapest fare");
      if (round >= 8) await fail(page, "Every fare tried was fully booked");
      full.add(picked[0]!.fareId);
      continue;
    }
    if (step === "after-check" && round < 3) {
      await hooks.log("the check swallowed the flight pick: picking it again");
      continue;
    }
    if (step !== "ready") {
      if (!(await signedInLink(page).isVisible())) throw new OverlandSignedOutError("Overland signed the bot out");
      await fail(page, "Overland's passenger form didn't open");
    }
    await hooks.confirmed(picked.map((p) => `${p.flight.number} ${p.flight.departureTime}`).join(" + "));
    break;
  }

  // --- Passengers ---
  await hooks.stage("FILLING_PASSENGER_DETAILS");
  await fillPassengers(page, b);
  await hooks.log(`${b.passengers.length} passenger(s) filled in`);
  if (options.stopAtPassengers) return null;
  await hooks.stillWanted();
  await page.locator("#btn_continue").click();
  const onItinerary = async () => /\/itinerary/i.test(page.url()) && (await visibleText(page, /Hold my booking|Pay online/i).isVisible());
  let accepted = await arrive(page, "the itinerary", onItinerary, 40_000, hooks);
  if (accepted === "after-check" && (await form.isVisible().catch(() => false))) {
    // The check swallowed the form being sent. Nothing is held at this point, so it is sent once more.
    await hooks.log("the check swallowed the passenger details: sending them again");
    await fillPassengers(page, b);
    await page.locator("#btn_continue").click();
    accepted = await arrive(page, "the itinerary", onItinerary, 40_000, hooks);
  }
  if (accepted !== "ready") await fail(page, "Overland didn't accept the passenger details");
  await hooks.confirmed("passenger details accepted");

  // --- Itinerary: the right people, on the right flights, at the right price ---
  await hooks.stage("REVIEWING_ITINERARY");
  const body = (await page.locator("body").innerText()).replace(/\s+/g, " ").toLowerCase();
  for (const p of b.passengers) if (!body.includes(p.lastName.toLowerCase())) throw new Error(`Overland's itinerary doesn't show ${p.firstName} ${p.lastName}`);
  for (const { flight } of picked) if (flight.number && !body.replace(/\s/g, "").includes(flight.number.toLowerCase())) throw new Error(`Overland's itinerary doesn't show flight ${flight.number}`);
  await acceptTerms(page);
  await hooks.confirmed("terms accepted");

  // --- Hold: only the free one ---
  // The options load after the page does.
  await page.locator("#psps input[data-terminalid]").first().waitFor({ state: "attached", timeout: 25_000 }).catch(() => fail(page, "Overland's payment options didn't load, so nothing was held"));
  await page.waitForTimeout(1_000);
  const holdButton = page.locator(".hmbLink .hmbb").filter({ visible: true }).first();
  if (!(await holdButton.isVisible())) throw new Error("INSTANT_PAYMENT_ONLY: Overland offers no hold on this flight, only payment");
  const holdLine = page.locator("#hmb .hmbfree");
  if (!(await holdLine.isVisible())) await holdButton.click();
  await holdLine.waitFor({ state: "visible" }).catch(() => {});
  await page.waitForTimeout(700);
  if (!(await holdLine.isVisible()) || !/Booking will be held until/i.test(await holdLine.innerText())) throw new Error("INSTANT_PAYMENT_ONLY: Overland offers no free hold on this flight, only payment");
  const onlyHoldTicked = async () => (await tickedPayment(page)).join() === HOLD_CODE;
  const holdBox = page.locator(`#hmb input[data-terminalid="${HOLD_CODE}"]`);
  if ((await holdBox.count()) === 1 && !(await holdBox.isChecked())) await holdBox.evaluate((el) => (el as HTMLInputElement).click());
  await page.waitForTimeout(500);
  // A card option the site ticked by itself at the start is unticked.
  await page.evaluate((hold) => document.querySelectorAll<HTMLInputElement>("#psps input[data-terminalid]").forEach((i) => { if (i.checked && i.getAttribute("data-terminalid") !== hold) i.click(); }), HOLD_CODE);
  await page.waitForTimeout(300);
  if (!(await onlyHoldTicked())) throw new Error(`The hold option couldn't be ticked alone, so nothing was sent (ticked: ${(await tickedPayment(page)).join(", ") || "none"})`);
  await hooks.confirmed("free hold chosen");
  const holdExpiresAt = holdUntil(await holdLine.innerText());
  const send = page.locator(".paymentButtonText .btnPay").filter({ visible: true }).first();
  await send.waitFor({ state: "visible" });
  if (/\bdisabled\b/.test((await send.getAttribute("class")) ?? "")) await fail(page, "Overland's last button stayed switched off, so nothing was held");
  await hooks.stage("CREATING_HOLD");
  await hooks.stillWanted();
  if (await securityCheckShown(page)) await arrive(page, "the itinerary", onItinerary, 20_000, hooks);
  await hooks.holdPressed();
  if (!(await onlyHoldTicked())) throw new Error("The payment option changed before the hold was sent; nothing was sent");
  // From here nothing is ever pressed twice.
  await hooks.log("hold sent");
  await send.click();
  const onBooking = async () => /\/booking\//i.test(page.url()) && readBookingPage(await page.locator("body").innerText()).ref !== null;
  const refusal = page.locator("#processBookingErrorPop, #sessionExpiryErrorPop").filter({ visible: true }).first();
  const answered = async () => blocked || (await onBooking()) || (await refusal.isVisible());
  let held = await arrive(page, "the booking page", answered, 90_000, hooks).catch(async (err: unknown) => {
    throw new Error(`${HOLD_UNCLEAR}: ${err instanceof Error ? err.message : String(err)}. The hold had been sent: check "Your bookings" on Overland before trying again`);
  });
  if (blocked && sent === 0) throw new Error("Overland's page tried to send something other than the free hold, so it was blocked. Nothing was held or paid");
  if (held === "ready" && !(await onBooking())) held = "no";
  if (held !== "ready") {
    const said = await noticeText(page);
    throw new Error(`${HOLD_UNCLEAR}: the hold was sent but Overland's booking page didn't open${said ? ` (it says: ${said})` : ""}. Check "Your bookings" on Overland before trying again`);
  }
  await page.waitForTimeout(2_000);
  const shown = readBookingPage(await page.locator("body").innerText());
  await hooks.log(`held: ${shown.ref} (${shown.status ?? "no status"})`);
  const flights = await pictureBetween(page, /^Booking ref:?\s*[A-Z0-9]+$/, /^Additional flight information/, 600);
  const travellers = await pictureBetween(page, /^Traveler Details$/, /^Total\s*\D{0,8}[\d,.]+$/, 400);
  return { pnr: shown.ref!, holdExpiresAt, totalPayable: shown.total ?? expected, flights, travellers };
}

export const onlyForTest = { tickedPayment, pictureBetween };
