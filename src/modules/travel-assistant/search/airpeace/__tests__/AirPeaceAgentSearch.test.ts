import { beforeEach, describe, expect, it, jest } from "@jest/globals";

const store = { alert: null as null | { since: string; reason: string; announced: boolean }, raised: [] as string[], cleared: 0 };
jest.mock("../../../booking/airpeace/sessionStore", () => ({
  signInAlert: async () => store.alert,
  raiseSignInAlert: async (reason: string) => void store.raised.push(reason),
  clearSignInAlert: async () => {
    store.cleared += 1;
    store.alert = null;
  },
  refreshSignIn: async () => {},
  storedSignIn: async () => ({ savedAt: "", state: { cookies: [], origins: [] } }),
}));

import { airPeaceAgentFirst, alertStillBlocks, ALERT_RETRY_MS, portalCabins, toFlightOptions } from "../AirPeaceAgentSearch";
import { StaffSignInNeeded } from "../../../booking/airpeace/savedSession";
import type { FlightSearchQuery, FlightSearchResult } from "../../../core/types";

const q = (over: Partial<FlightSearchQuery> = {}): FlightSearchQuery => ({ origin: "LOS", destination: "ABV", date: "2026-12-24", purpose: "booking", ...over }) as FlightSearchQuery;
const flight = (flightNo: string, departs: string, fare: number, stops = 0) => ({
  flightNo, from: "LOS", to: "ABV", stops, departs: `2026-12-24T${departs}`, arrives: `2026-12-24T${departs.replace(/^(\d\d)/, (h) => String(+h + 1).padStart(2, "0"))}`, fare, currency: "NGN",
});
const fallbackResult = (query: FlightSearchQuery): FlightSearchResult => ({ query, options: [], searchedAt: "flybro" });

describe("Air Peace quotes from the agent portal", () => {
  beforeEach(() => {
    store.alert = null;
    store.raised = [];
    store.cleared = 0;
  });

  it("which cabins are searched on the portal", () => {
    expect(portalCabins(q())).toEqual(["ECONOMY"]);
    expect(portalCabins(q({ cabins: ["Economy", "Business"] }))).toEqual(["ECONOMY", "BUSINESS"]);
    expect(portalCabins(q({ cabins: ["Business", "Economy", "Premium Eco"] }))).toEqual(["ECONOMY", "BUSINESS"]);
    // One end in Nigeria is enough (Ibom Accra-Lagos, TDIS 2026-12-23); neither end isn't.
    expect(portalCabins(q({ origin: "ACC", destination: "LOS" }))).toEqual(["ECONOMY"]);
    expect(portalCabins(q({ destination: "ACC" }))).toEqual(["ECONOMY"]);
    expect(portalCabins(q({ origin: "ACC", destination: "LON" }))).toBeNull();
  });

  it("one line per flight, both cabins, the bot's Air Peace price", () => {
    const options = toFlightOptions(
      [
        { cabin: "ECONOMY", flights: [flight("P4-7124", "07:00", 116400), flight("P4-7120", "06:30", 125900), flight("P4-9999", "09:00", 99000, 1)] },
        { cabin: "BUSINESS", flights: [flight("P4-7120", "06:30", 300000)] },
      ],
      "2026-12-24",
      (fare) => fare + 1
    );
    expect(options.map((o) => [o.flightNumber, o.departureTime, o.fare, o.fareClasses.map((c) => `${c.name} ${c.fare}`)])).toEqual([
      ["P4-7120", "06:30", 125901, ["Economy 125901", "Business 300001"]],
      ["P4-7124", "07:00", 116401, ["Economy 116401"]],
    ]);
    expect(options[0]).toMatchObject({ airline: "Air Peace", arrivalTime: "07:30", durationMinutes: 60, currency: "NGN" });
  });

  it("a quote (Q) never signs in to the portal: FlyBro (TDIS, 2026-12-22)", async () => {
    const fallback = jest.fn(async (query: FlightSearchQuery) => fallbackResult(query));
    const portal = jest.fn();
    const result = await airPeaceAgentFirst(fallback, (f) => f, portal as never)(q({ purpose: undefined }));
    expect(result.searchedAt).toBe("flybro");
    expect(portal).not.toHaveBeenCalled();
  });

  it("portal fares when it answers", async () => {
    const fallback = jest.fn(async (query: FlightSearchQuery) => fallbackResult(query));
    const portal = jest.fn(async (query: FlightSearchQuery) => ({ query, options: [{ flightNumber: "P4-7120" }], searchedAt: "portal" }) as unknown as FlightSearchResult);
    const result = await airPeaceAgentFirst(fallback, (f) => f, portal as never)(q());
    expect(result.searchedAt).toBe("portal");
    expect(fallback).not.toHaveBeenCalled();
  });

  it("sign-in run out: FlyBro, and the control room is asked once", async () => {
    const flybroHas = jest.fn(async (query: FlightSearchQuery) => ({ ...fallbackResult(query), options: [{ flightNumber: "P4 7120" }] as never }));
    const fallback = jest.fn(async (query: FlightSearchQuery) => fallbackResult(query));
    const portal = jest.fn(async () => {
      throw new StaffSignInNeeded("sign-in");
    });
    const search = airPeaceAgentFirst(flybroHas, (f) => f, portal as never);
    expect((await search(q())).searchedAt).toBe("flybro");
    expect(store.raised).toEqual(["Air Peace needs a staff member to sign in again."]);
    store.alert = { since: "x", reason: "y", announced: false };
    await search(q());
    expect(portal).toHaveBeenCalledTimes(1); // not tried again until someone signs in
  });

  it("no sign-in sent to the server yet: FlyBro, and no alert", async () => {
    const fallback = jest.fn(async (query: FlightSearchQuery) => fallbackResult(query));
    const none = jest.fn(async () => {
      throw new StaffSignInNeeded("no-session");
    });
    expect((await airPeaceAgentFirst(fallback, (f) => f, none as never)(q())).searchedAt).toBe("flybro");
    expect(store.raised).toEqual([]);
  });

  it("any other failure, nothing found, London, Premium: FlyBro", async () => {
    const fallback = jest.fn(async (query: FlightSearchQuery) => fallbackResult(query));
    const broken = jest.fn(async () => {
      throw new Error("page didn't load");
    });
    const flybroHas = jest.fn(async (query: FlightSearchQuery) => ({ ...fallbackResult(query), options: [{ flightNumber: "P4 7120" }] as never }));
    expect((await airPeaceAgentFirst(flybroHas, (f) => f, broken as never)(q())).searchedAt).toBe("flybro");
    const empty = jest.fn(async (query: FlightSearchQuery) => ({ query, options: [], searchedAt: "portal" }));
    expect((await airPeaceAgentFirst(fallback, (f) => f, empty as never)(q())).searchedAt).toBe("flybro");
    const unused = jest.fn();
    await airPeaceAgentFirst(fallback, (f) => f, unused as never)(q({ origin: "ACC", destination: "LON" }));
    await airPeaceAgentFirst(fallback, (f) => f, unused as never)(q({ cabins: ["Premium Eco"] }));
    expect(unused).not.toHaveBeenCalled();
    expect(store.raised).toEqual([]);
  });

  it("portal couldn't be searched and FlyBro fails or finds nothing: the portal's reason, not 'no flights' (TDIS, 2026-12-21)", async () => {
    const elsewhere = jest.fn(async () => {
      throw new Error("Air Peace says this login is already signed in somewhere else.");
    });
    const none = jest.fn(async (query: FlightSearchQuery) => fallbackResult(query));
    await expect(airPeaceAgentFirst(none, (f) => f, elsewhere as never)(q())).rejects.toThrow(/signed in somewhere else\. FlyBro, the backup, found no flights/);
    const wrong = jest.fn(async () => {
      throw new Error("Air Peace doesn't fly LOS to ABV on 2026-12-26 (no flight scheduled on FlyBro)");
    });
    await expect(airPeaceAgentFirst(wrong, (f) => f, elsewhere as never)(q())).rejects.toThrow(/^Air Peace says this login is already signed in somewhere else\. FlyBro, the backup, also failed: Air Peace doesn't fly/);
  });

  it("the portal and FlyBro both say no flight: none, not a failure (TDIS, 2026-12-30)", async () => {
    const notSold = jest.fn(async () => {
      throw new Error("Ibom Air doesn't offer UYO to ABV in its search list.");
    });
    const empty = jest.fn(async (query: FlightSearchQuery) => ({ query, options: [], searchedAt: "portal" }));
    const notFlown = jest.fn(async () => {
      throw new Error("Ibom Air doesn't fly UYO to ABV on 2026-12-31 (no flight scheduled on FlyBro)");
    });
    const none = jest.fn(async (query: FlightSearchQuery) => fallbackResult(query));
    for (const portal of [notSold, empty]) for (const backup of [notFlown, none]) {
      expect((await airPeaceAgentFirst(backup, (f) => f, portal as never)(q())).options).toEqual([]);
    }
    // Only one of them answered: still a failure.
    const down = jest.fn(async () => {
      throw new Error("FlyBro didn't load");
    });
    await expect(airPeaceAgentFirst(down, (f) => f, notSold as never)(q())).rejects.toThrow(/also failed: FlyBro didn't load/);
    await expect(airPeaceAgentFirst(down, (f) => f, empty as never)(q())).rejects.toThrow("FlyBro didn't load");
    const noSession = jest.fn(async () => {
      throw new StaffSignInNeeded("no-session");
    });
    await expect(airPeaceAgentFirst(notFlown, (f) => f, noSession as never)(q())).rejects.toThrow(/doesn't fly/);
  });

  it("MB's seat check: the portal only, never FlyBro (TDIS, 2026-12-22)", async () => {
    const fallback = jest.fn(async (query: FlightSearchQuery) => ({ ...fallbackResult(query), options: [{ flightNumber: "P4 7120" }] as never }));
    const portal = jest.fn(async (query: FlightSearchQuery) => ({ query, options: [{ flightNumber: "P4-7120" }], searchedAt: "portal" }) as unknown as FlightSearchResult);
    expect((await airPeaceAgentFirst(fallback, (f) => f, portal as never)(q({ purpose: "watch" }))).searchedAt).toBe("portal");
    const broken = jest.fn(async () => {
      throw new Error("page didn't load");
    });
    await expect(airPeaceAgentFirst(fallback, (f) => f, broken as never)(q({ purpose: "watch" }))).rejects.toThrow("page didn't load");
    const empty = jest.fn(async (query: FlightSearchQuery) => ({ query, options: [], searchedAt: "portal" }));
    expect((await airPeaceAgentFirst(fallback, (f) => f, empty as never)(q({ purpose: "watch" }))).searchedAt).toBe("portal");
    store.alert = { since: "x", reason: "Invalid password", announced: true };
    await expect(airPeaceAgentFirst(fallback, (f) => f, portal as never)(q({ purpose: "watch" }))).rejects.toThrow(/needs a sign-in: Invalid password/);
    expect(fallback).not.toHaveBeenCalled();
  });
});

describe("portal searches take turns", () => {
  it("one at a time, in order", async () => {
    const { inTurn } = await import("../AirPeaceAgentSearch");
    const log: string[] = [];
    const job = (name: string, ms: number) => () =>
      new Promise<string>((r) => {
        log.push(`start ${name}`);
        setTimeout(() => {
          log.push(`end ${name}`);
          r(name);
        }, ms);
      });
    expect(await Promise.all([inTurn(job("a", 30)), inTurn(job("b", 5))])).toEqual(["a", "b"]);
    expect(log).toEqual(["start a", "end a", "start b", "end b"]);
  });

  it("gives up when its turn doesn't come in time, and the queue goes on", async () => {
    const { inTurn, PortalBusyError } = await import("../AirPeaceAgentSearch");
    const slow = inTurn(() => new Promise((r) => setTimeout(() => r("slow"), 80)));
    const late = inTurn(async () => "late", 20);
    await expect(late).rejects.toBeInstanceOf(PortalBusyError);
    expect(await slow).toBe("slow");
    expect(await inTurn(async () => "next", 200)).toBe("next");
  });
});

describe("a sign-in alert with no refusal is tried again after 15 minutes (Arik, TDIS, 2026-12-23)", () => {
  const raised = "2026-12-23T12:05:21.571Z";
  const at = (min: number) => Date.parse(raised) + min * 60_000;
  const alert = (reason = "Arik Air didn't accept the saved login.") => ({ since: raised, reason, announced: true });

  it("blocks for 15 minutes, then not; a retry blocks it 15 minutes more", () => {
    expect(ALERT_RETRY_MS).toBe(15 * 60_000);
    expect(alertStillBlocks(alert(), at(14))).toBe(true);
    expect(alertStillBlocks(alert(), at(16))).toBe(false);
    expect(alertStillBlocks(alert(), at(40), at(30))).toBe(true);
    expect(alertStillBlocks(alert(), at(46), at(30))).toBe(false);
  });
  it("a security check, or an alert with no readable time, keeps blocking", () => {
    expect(alertStillBlocks(alert("Arik Air showed a security check after the sign-in, so I stopped."), at(600))).toBe(true);
    expect(alertStillBlocks({ since: "x", reason: "y", announced: false }, at(600))).toBe(true);
  });
  it("an old alert: the portal is tried, and when it answers the alert is cleared", async () => {
    store.alert = { since: new Date(Date.now() - 20 * 60_000).toISOString(), reason: "Air Peace didn't accept the saved login.", announced: true };
    const fallback = jest.fn(async (query: FlightSearchQuery) => fallbackResult(query));
    const portal = jest.fn(async (query: FlightSearchQuery) => ({ query, options: [{ flightNumber: "P4-7120" }], searchedAt: "portal" }) as unknown as FlightSearchResult);
    expect((await airPeaceAgentFirst(fallback, (f) => f, portal as never)(q())).searchedAt).toBe("portal");
    expect(store.cleared).toBe(1);
    expect(fallback).not.toHaveBeenCalled();
  });
});

describe("purpose portal: the portal only (TDIS, 2026-12-23)", () => {
  beforeEach(() => {
    store.alert = null;
    store.raised = [];
  });
  const portalQ = q({ purpose: "portal" });
  it("the portal's fares, or a plain failure: never FlyBro", async () => {
    const fallback = jest.fn(async (query: FlightSearchQuery) => fallbackResult(query));
    const found = { query: portalQ, options: [{}], searchedAt: "portal" } as unknown as FlightSearchResult;
    expect(await airPeaceAgentFirst(fallback, (f) => f, async () => found)(portalQ)).toBe(found);
    const none = { query: portalQ, options: [], searchedAt: "portal" } as FlightSearchResult;
    expect(await airPeaceAgentFirst(fallback, (f) => f, async () => none)(portalQ)).toBe(none);
    const { PortalBusyError } = await import("../AirPeaceAgentSearch");
    await expect(airPeaceAgentFirst(fallback, (f) => f, async () => { throw new PortalBusyError(); })(portalQ)).rejects.toThrow(/portal is busy/);
    expect(fallback).not.toHaveBeenCalled();
    expect(store.raised).toEqual([]);
  });
  it("waits for the booking ahead without taking a place in the line", async () => {
    const { inTurn, laneFree, PortalBusyError } = await import("../AirPeaceAgentSearch");
    const order: string[] = [];
    let endFirst!: () => void;
    const first = inTurn(() => new Promise<void>((r) => (endFirst = r)).then(() => void order.push("booking 1")), 1000, "LANE-T");
    await expect(laneFree("LANE-T", 20)).rejects.toBeInstanceOf(PortalBusyError);
    const quote = laneFree("LANE-T", 1000).then(() => void order.push("quote"));
    const second = inTurn(async () => { await new Promise((r) => setTimeout(r, 20)); order.push("booking 2"); }, 1000, "LANE-T");
    endFirst();
    await Promise.all([first, second, quote]);
    expect(order).toEqual(["booking 1", "booking 2", "quote"]);
    await laneFree("LANE-NEVER-USED", 1);
  });
});

describe("a quote on a login nobody is using (TDIS, 2026-12-23)", () => {
  const login = (username: string, off = false) => ({ username, password: "x", off });
  it("in the order given; in use, refused or busy ones are passed over", async () => {
    const { onFreeLogin } = await import("../AirPeaceAgentSearch");
    const { LoginInUse } = await import("../../../booking/crane/craneSignIn");
    const { whileBusy } = await import("../../../booking/airpeace/busyLogins");
    const tried: string[] = [];
    const run = async (l: { username: string }) => {
      tried.push(l.username);
      if (l.username === "B") throw new LoginInUse("Air Peace");
      if (l.username === "C") throw new StaffSignInNeeded("sign-in");
      return l.username;
    };
    const got = await whileBusy("AIRPEACE", "a", () => onFreeLogin("AIRPEACE", [login("A", true), login("B"), login("C"), login("D")], run, async () => "in line"));
    expect(got).toBe("D");
    expect(tried).toEqual(["B", "C", "D"]);
  });
  it("none left: in line with the bookings; a security check or a missing route stops it", async () => {
    const { onFreeLogin } = await import("../AirPeaceAgentSearch");
    const inLine = jest.fn(async () => "in line");
    expect(await onFreeLogin("ARIK", [], async () => "x", inLine)).toBe("in line");
    await expect(onFreeLogin("ARIK", [login("A"), login("B")], async () => { throw new StaffSignInNeeded("security-check"); }, inLine)).rejects.toThrow();
    await expect(onFreeLogin("ARIK", [login("A"), login("B")], async () => { throw new Error("Arik Air doesn't offer X to Y"); }, inLine)).rejects.toThrow(/doesn't offer/);
    expect(inLine).toHaveBeenCalledTimes(1);
  });
});
