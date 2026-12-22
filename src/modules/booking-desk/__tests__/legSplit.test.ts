import { describe, it, expect } from "@jest/globals";
import { missingDetails, type BookingRequest } from "../bookingRequest";
import { splitLegs } from "../legSections";
import { readLegRequests } from "../legSplit";

// The customer's message of 2026-12-21, word for word.
const MESSAGE = "B\n\nMr Shokare Daisy\nWarri - Lagos Dec 26th 12:35pm\nLagos - Abuja Jan 2nd 10:50am\nEnugu Air\n07068886283\nDonbryanlogisticsltd@gmail.com";

// Stands in for the AI reader: finds only what is written in the text it is given.
const read = async (text: string): Promise<BookingRequest> => ({
  airline: /enugu air/i.test(text) ? "ENUGU" : /united/i.test(text) ? "UNITED" : null,
  airlineText: null,
  // The AI may read a two-journey text as a round trip: the leg's own route wins.
  origin: /warri/i.test(text) ? "QRW" : /lagos/i.test(text) ? "LOS" : null,
  destination: /abuja/i.test(text) ? "ABV" : null,
  date: /Dec 26/i.test(text) ? "2026-12-26" : /Jan 2/i.test(text) ? "2027-01-02" : null,
  time: /12:35pm/i.test(text) ? "12:35" : /10:50am/i.test(text) ? "10:50" : null,
  returnDate: /Jan 2/i.test(text) && /Dec 26/i.test(text) ? "2027-01-02" : null,
  returnTime: null,
  cabin: "ECONOMY",
  passengers: /Shokare/.test(text) ? [{ title: /Mr /.test(text) ? "Mr" : null, firstName: "Daisy", lastName: "Shokare" }] : [],
  phone: /07068886283/.test(text) ? "07068886283" : null,
  email: /gmail/i.test(text) ? "donbryanlogisticsltd@gmail.com" : null,
});

describe("multi-city requests (TDIS, 2026-12-21)", () => {
  it("the customer's message is two journeys", () => {
    const cut = splitLegs(MESSAGE)!;
    expect(cut.legs.map((l) => `${l.origin}-${l.destination}`)).toEqual(["QRW-LOS", "LOS-ABV"]);
    expect(cut.shared).toContain("Shokare");
    expect(cut.shared).toContain("Enugu Air");
  });

  it("a round trip, or one journey, is not split", () => {
    expect(splitLegs("B United\nAbv-Los 20 Dec 7am\nLos-Abv 27 Dec 5pm\nMr John Okafor")).toBeNull();
    expect(splitLegs("B United\nBni-Los 18th Dec to return Los-Bni 21st Dec\nMr John Okafor")).toBeNull();
    expect(splitLegs("B United\nANA ABV 03 JAN\nAbdullahi Mamudu")).toBeNull();
  });

  it("each journey is a one-way booking with its own date and time, for the same passenger", async () => {
    const legs = (await readLegRequests({ text: MESSAGE }, read))!;
    expect(legs.map((l) => [l.airline, l.origin, l.destination, l.date, l.time, l.returnDate])).toEqual([
      ["ENUGU", "QRW", "LOS", "2026-12-26", "12:35", null],
      ["ENUGU", "LOS", "ABV", "2027-01-02", "10:50", null],
    ]);
    for (const l of legs) {
      expect(l.passengers).toEqual([{ title: "Mr", firstName: "Daisy", lastName: "Shokare" }]);
      expect(missingDetails(l)).toEqual([]);
    }
  });

  it("the airline in a reply is for every journey, and the routes stay", async () => {
    const text = MESSAGE.replace("Enugu Air\n", "");
    const legs = (await readLegRequests({ text, changes: ["B United"] }, read))!;
    expect(legs.map((l) => `${l.airline} ${l.origin}-${l.destination}`)).toEqual(["UNITED QRW-LOS", "UNITED LOS-ABV"]);
  });

  it("the names are the same on every journey, even when a read splits them the other way", async () => {
    let n = 0;
    const flip = async (text: string) => {
      const r = await read(text);
      return n++ === 1 ? { ...r, passengers: r.passengers.map((p) => ({ ...p, firstName: p.lastName, lastName: p.firstName })) } : r;
    };
    const legs = (await readLegRequests({ text: MESSAGE }, flip))!;
    expect(legs.map((l) => l.passengers)).toEqual([
      [{ title: "Mr", firstName: "Daisy", lastName: "Shokare" }],
      [{ title: "Mr", firstName: "Daisy", lastName: "Shokare" }],
    ]);
  });
});

describe("a return to somewhere else is two journeys (TDIS, 2026-12-22)", () => {
  it("one line or two; a real round trip stays one", async () => {
    const { splitLegs } = await import("../legSections");
    const one = splitLegs("B Airpeace\nMr. BELLOOLADAYO ABDULLATEEF\nLos-abv 26th 8am return abv to phc 27th 1pm\n08052273637 mohys@gmail.com");
    expect(one?.legs.map((l) => `${l.origin}-${l.destination}`)).toEqual(["LOS-ABV", "ABV-PHC"]);
    expect(one?.shared).toContain("BELLOOLADAYO");
    expect(one?.shared).not.toMatch(/return/i);
    const two = splitLegs("B Air Peace\nMr Ade Bello\nLOS-ABV 26 Dec 8am\nreturn to PHC 27 Dec 1pm");
    expect(two?.legs.map((l) => `${l.origin}-${l.destination}`)).toEqual(["LOS-ABV", "ABV-PHC"]);
    expect(splitLegs("B Air Peace Mr Ade Bello LOS-ABV 26 Dec 8am return 27 Dec 1pm")).toBeNull();
    expect(splitLegs("B Air Peace Mr Ade Bello LOS-ABV 26 Dec 8am return abv-los 27 Dec 1pm")).toBeNull();
    expect(splitLegs("B Air Peace Mr Ade Bello LOS-ABV 26 Dec 8am return to Lagos 27 Dec")).toBeNull();
  });
});
