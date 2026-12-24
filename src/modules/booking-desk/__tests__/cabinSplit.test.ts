import { describe, it, expect } from "@jest/globals";
import { missingDetails, type BookingRequest } from "../bookingRequest";
import { splitCabins } from "../cabinSections";
import { readCabinRequests } from "../cabinSplit";

// The customer's message of 2026-12-20, word for word.
const MESSAGE = "Abv los 12pm 20th Dec\n\nBusiness class: Elijah Friday\n\nEconomy\nAKINBO Oluwatosin Osamudiame\n\nIreoluwa Abimbola Giwa-Osagie";
const CONTACT = "08031234567 a@b.com";

// Stands in for the AI reader: finds only what is written in the text it is given.
const PEOPLE: [RegExp, string | null, string, string][] = [
  [/Elijah/, "Mr", "Elijah", "Friday"],
  [/AKINBO/, null, "Oluwatosin Osamudiame", "AKINBO"],
  [/Giwa/, "Ms", "Ireoluwa Abimbola", "Giwa-Osagie"],
  [/Musa/, "Mr", "Musa", "Bello"],
];
const seen: string[] = [];
const read = async (text: string): Promise<BookingRequest> => {
  seen.push(text);
  const airline = /value\s*jet/i.test(text) ? "VALUEJET" : /united/i.test(text) ? "UNITED" : null;
  return {
    airline,
    airlineText: !airline && /ibom/i.test(text) ? "Ibom Air" : null,
    origin: /abv/i.test(text) ? "ABV" : null,
    destination: /los/i.test(text) ? "LOS" : null,
    date: /20(th)? Dec/i.test(text) ? "2099-12-20" : /22 Dec/i.test(text) ? "2099-12-22" : null,
    time: /12pm/i.test(text) ? "12:00" : /\b7am/i.test(text) ? "07:00" : null,
    returnDate: null,
    returnTime: null,
    cabin: /business/i.test(text) ? "BUSINESS" : "ECONOMY",
    passengers: PEOPLE.filter(([re]) => re.test(text)).map(([, title, firstName, lastName]) => ({ title, firstName, lastName })),
    phone: /08031234567/.test(text) ? "08031234567" : null,
    email: /a@b\.com/.test(text) ? "a@b.com" : null,
  };
};
const brief = (rs: BookingRequest[] | null) => rs?.map((r) => `${r.airline ?? r.airlineText} ${r.cabin} ${r.time}: ${r.passengers.map((p) => p.lastName).join(", ")}`);

describe("cutting the message up", () => {
  it("the customer's message: business one, economy two", () => {
    const cut = splitCabins(MESSAGE)!;
    expect(cut.shared).toBe("Abv los 12pm 20th Dec");
    expect(cut.sections.map((s) => s.cabin)).toEqual(["BUSINESS", "ECONOMY"]);
    expect(cut.sections[0].text).toContain("Elijah Friday");
    expect(cut.sections[1].text).toContain("AKINBO");
    expect(cut.sections[1].text).toContain("Giwa-Osagie");
    expect(cut.sections[1].text).not.toContain("Elijah");
  });
  it("the cabin after the name, under the names, or on the trip's line", () => {
    expect(splitCabins("Abv los 20 Dec\nElijah Friday - business\nMusa Bello - economy")!.sections.map((s) => s.text)).toEqual(["Elijah Friday - business", "Musa Bello - economy"]);
    expect(splitCabins("Abv los 20 Dec\nElijah Friday business, Musa Bello economy")!.sections).toHaveLength(2);
    const under = splitCabins("Abv los 20 Dec\nElijah Friday\nBusiness\n\nMusa Bello\nEconomy")!;
    expect(under.sections[0].text).toContain("Elijah Friday");
    expect(under.sections[1].text).toContain("Musa Bello");
    const onTrip = splitCabins("Abv los 20 Dec business class\nElijah Friday\nEconomy\nMusa Bello")!;
    expect(onTrip.shared).toMatch(/Abv los 20 Dec/);
    expect(onTrip.sections[0].text).toContain("Elijah Friday");
  });
  it("one cabin, a choice, a cabin per way, or an unclear layout stay one request", () => {
    for (const t of [
      "Abv los 20 Dec business\nElijah Friday",
      "Abv los 20 Dec economy or premium\nElijah Friday",
      "Abuja to Lagos 20 Dec business class, return 27 Dec economy\nElijah Friday",
      "Abv los 20 Dec business\nreturn 27 Dec\neconomy\nElijah Friday",
      "Abv los business for Elijah Friday and economy for Musa Bello",
    ]) expect(splitCabins(t)).toBeNull();
  });
});

describe("one booking per cabin (TDIS, 2026-12-20)", () => {
  it("one airline, named in a reply: both cabins on it", async () => {
    const r = await readCabinRequests({ text: `${MESSAGE}\n${CONTACT}`, changes: ["United"] }, read);
    expect(brief(r)).toEqual(["UNITED BUSINESS 12:00: Friday", "UNITED ECONOMY 12:00: AKINBO, Giwa-Osagie"]);
    expect(r!.every((x) => x.origin === "ABV" && x.date === "2099-12-20" && x.phone === "08031234567" && x.email === "a@b.com")).toBe(true);
  });
  it("one airline, named beside one cabin or above both", async () => {
    expect(brief(await readCabinRequests({ text: MESSAGE.replace("Economy", "Economy ValueJet") }, read))).toEqual(["VALUEJET BUSINESS 12:00: Friday", "VALUEJET ECONOMY 12:00: AKINBO, Giwa-Osagie"]);
    expect(brief(await readCabinRequests({ text: `United ${MESSAGE}` }, read))).toEqual(["UNITED BUSINESS 12:00: Friday", "UNITED ECONOMY 12:00: AKINBO, Giwa-Osagie"]);
  });
  it("the airline is told to the reader (it decides the order of the names)", async () => {
    seen.length = 0;
    await readCabinRequests({ text: MESSAGE, changes: ["ValueJet"] }, read);
    expect(seen.filter((t) => /Friday|AKINBO/.test(t)).every((t) => /Airline: ValueJet/.test(t))).toBe(true);
  });
  it("two airlines: each cabin on its own", async () => {
    const text = MESSAGE.replace("Business class", "ValueJet business class").replace("Economy", "United economy");
    expect(brief(await readCabinRequests({ text }, read))).toEqual(["VALUEJET BUSINESS 12:00: Friday", "UNITED ECONOMY 12:00: AKINBO, Giwa-Osagie"]);
  });
  it("two airlines given in the reply", async () => {
    for (const reply of ["Business ValueJet\nEconomy United", "business ValueJet, economy United"]) {
      expect(brief(await readCabinRequests({ text: MESSAGE, changes: [reply] }, read))).toEqual(["VALUEJET BUSINESS 12:00: Friday", "UNITED ECONOMY 12:00: AKINBO, Giwa-Osagie"]);
    }
  });
  it("one airline the bot doesn't book: only the other is booked", async () => {
    const text = MESSAGE.replace("Business class", "Emirates business class").replace("Economy", "United economy");
    expect(brief(await readCabinRequests({ text }, read))).toEqual(["UNITED ECONOMY 12:00: AKINBO, Giwa-Osagie"]);
  });
  it("only an airline the bot doesn't book: nothing is booked", async () => {
    const r = (await readCabinRequests({ text: `Emirates ${MESSAGE}` }, read))!;
    expect(r.flatMap((x) => missingDetails(x, "2099-01-01")).some((m) => /^airline\s+—/.test(m))).toBe(true);
  });
  it("a time beside a cabin is that booking's", async () => {
    const r = await readCabinRequests({ text: "Abv los 20 Dec\nUnited business 7am\nElijah Friday\nUnited economy 12pm\nMusa Bello" }, read);
    expect(brief(r)).toEqual(["UNITED BUSINESS 07:00: Friday", "UNITED ECONOMY 12:00: Bello"]);
  });
  it("a new date is for both; moving everyone to economy makes it one booking", async () => {
    const moved = await readCabinRequests({ text: `United ${MESSAGE}`, changes: ["22 Dec"] }, read);
    expect(moved!.map((r) => r.date)).toEqual(["2099-12-22", "2099-12-22"]);
    expect(brief(await readCabinRequests({ text: `United ${MESSAGE}`, changes: ["economy"] }, read))).toEqual(["UNITED ECONOMY 12:00: Friday, AKINBO, Giwa-Osagie"]);
  });
  it("answers: a bare title, contact and airline fill both without moving anyone", async () => {
    const r = (await readCabinRequests({ text: MESSAGE, answers: `Miss\n${CONTACT}\nUnited` }, read))!;
    expect(brief(r)).toEqual(["UNITED BUSINESS 12:00: Friday", "UNITED ECONOMY 12:00: AKINBO, Giwa-Osagie"]);
    expect(r[0].passengers[0].title).toBe("Mr");
    expect(r[1].passengers[0].title).toBe("Miss");
    expect(r.flatMap((x) => missingDetails(x, "2099-01-01"))).toEqual([]);
  });
  it("an answer naming a passenger is about that passenger", async () => {
    const r = (await readCabinRequests({ text: `United ${MESSAGE}`, answers: "Mrs AKINBO Oluwatosin" }, read))!;
    expect(r.map((x) => x.passengers.length)).toEqual([1, 2]);
    expect(r[1].passengers[0]).toMatchObject({ title: "Mrs", firstName: "Oluwatosin Osamudiame", lastName: "AKINBO" });
  });
  it("someone in two cabins, or new travellers in a reply: read as one request", async () => {
    expect(await readCabinRequests({ text: "United abv los 20 Dec Elijah Friday\nBusiness\nMusa Bello\nEconomy\nAKINBO" }, read)).toBeNull();
    expect(await readCabinRequests({ text: MESSAGE, changes: ["United Mr Musa Bello"] }, read)).toBeNull();
  });
});

it("the cabin in brackets after each name: business one, economy two (TDIS, 2026-12-24)", () => {
  const cut = splitCabins("Lagos to abuja today\nArik 4:40pm\nMiss Dorcas Fapson -(BUSINESS CLASS)\n\nMiss Olushola Ijanusi -(ECONOMY)\n\nMiss Angel Osumade -(ECONOMY)")!;
  expect(cut.shared).toContain("Arik 4:40pm");
  expect(cut.sections.map((s) => s.cabin)).toEqual(["BUSINESS", "ECONOMY", "ECONOMY"]);
});
