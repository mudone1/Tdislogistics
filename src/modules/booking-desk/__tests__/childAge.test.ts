import { describe, it, expect, jest } from "@jest/globals";

jest.mock("@/modules/travel-assistant/ai/llmClient", () => ({ jsonCompletion: jest.fn() }));
jest.mock("@/lib/prisma", () => ({ prisma: {} }));

import { jsonCompletion } from "@/modules/travel-assistant/ai/llmClient";
import { ageOn, readBookingRequest } from "../bookingRequest";
import { ageGap, ageMarks, birthDateFor, nameWithoutKind, withoutAges } from "../childAge";
import { fillNins } from "../nin";
import { passengerGap } from "../passengerCheck";

const ai = jsonCompletion as unknown as jest.Mock<(...args: unknown[]) => Promise<string>>;
const TODAY = "2026-12-27";
/** "Amina: CHILD", "Amina: 14" (months), "Amina: -" */
const marks = (text: string, names: string[]) =>
  ageMarks(text, names.map((n) => { const [title, ...rest] = n.split(" "); return { title: title!, name: rest.join(" ") }; })).map((m) => (m ? (m.months ?? m.kind) : "-"));

describe("child, infant or an age beside a name (TDIS, 2026-12-27)", () => {
  it.each([
    ["Miss. Barakat Aliyu 10years", 120],
    ["Miss Barakat Aliyu 10year", 120],
    ["Miss Barakat Aliyu 10 years old", 120],
    ["Miss Barakat Aliyu (10yrs)", 120],
    ["Miss Barakat Aliyu - 10yr", 120],
    ["Miss Barakat Aliyu age 10", 120],
    ["Miss Barakat Aliyu 1year", 12],
    ["Miss Barakat Aliyu 1 year 2 month", 14],
    ["Miss Barakat Aliyu, 1yr and 2months", 14],
    ["Miss Barakat Aliyu 8 months", 8],
    ["Miss Barakat Aliyu child 10 years", 120],
    ["10 years Miss Barakat Aliyu", 120],
    ["Miss Barakat Aliyu child", "CHILD"],
    ["Miss Barakat Aliyu (Infant)", "INFANT"],
    ["Child Miss Barakat Aliyu", "CHILD"],
    ["Child: Barakat Aliyu", "CHILD"],
    ["infant - Miss Barakat Aliyu", "INFANT"],
    ["2. Miss Barakat Aliyu INF", "INFANT"],
    ["Baby Barakat Aliyu", "INFANT"],
    ["Miss Barakat Aliyu\n10 years", 120],
    ["Miss Barakat Aliyu\nInfant", "INFANT"],
    ["Miss Barakat Aliyu", "-"],
    ["Miss Barakat Aliyu 10am", "-"],
    ["Miss Barakat Aliyu 10 Jan", "-"],
  ])("%s", (line, said) => expect(marks(`B United ABV-LOS 2 Jan 7am\nMrs Aisha Bello\n${line}\n08031234567`, ["Mrs Aisha Bello", "Miss Barakat Aliyu"])).toEqual(["-", said]));

  it("on one line, each belongs to its own name", () => {
    const names = ["Mrs Ada Obi", "Miss Amina Obi", "Master David Obi"];
    expect(marks("Mrs Ada Obi, Miss Amina Obi child, Master David Obi infant", names)).toEqual(["-", "CHILD", "INFANT"]);
    expect(marks("Mrs Ada Obi, child Miss Amina Obi, infant Master David Obi", names)).toEqual(["-", "CHILD", "INFANT"]);
    expect(marks("Mrs Ada Obi, Miss Amina Obi, 5 years, Master David Obi, 1 year 2 months", names)).toEqual(["-", 60, 14]);
    expect(marks("Mrs Ada Obi child Miss Amina Obi and Master David Obi 3yrs", names)).toEqual(["-", "CHILD", 36]);
  });

  it("a heading is for the names below it", () => {
    const names = ["Mrs Ada Obi", "Miss Amina Obi", "Master Sani Obi", "Master David Obi"];
    expect(marks("Adult\nMrs Ada Obi\nChildren:\nMiss Amina Obi\nMaster Sani Obi\n1 Infant\nMaster David Obi\n08031234567", names)).toEqual(["-", "CHILD", "CHILD", "INFANT"]);
    expect(marks("Mrs Ada Obi\nMiss Amina Obi\nChild\nMaster Sani Obi 4years\nMaster David Obi\nInfant", names).slice(2)).toEqual([48, "INFANT"]);
  });

  it("the count of travellers marks nobody", () => {
    expect(marks("1 adult 1 child\nMrs Ada Obi\nMiss Amina Obi", ["Mrs Ada Obi", "Miss Amina Obi"])).toEqual(["-", "-"]);
  });

  it("the date of birth picked stays in its category for any trip in the next 12 months", () => {
    for (const today of ["2026-12-27", "2028-02-29", "2027-03-31"])
      for (const name of ["Barakat Aliyu", "Ada Obi", "Sani Bello", "X Y", "Chukwuemeka Oluwaseun Okafor"]) {
        const late = `${Number(today.slice(0, 4)) + 1}${today.slice(4).replace("02-29", "02-28")}`;
        const child = birthDateFor({ kind: "CHILD", months: null }, name, today);
        const infant = birthDateFor({ kind: "INFANT", months: null }, name, today);
        expect(infant < today).toBe(true);
        expect(ageOn(infant, late)).toBeLessThan(2);
        expect(ageOn(child, today)).toBeGreaterThanOrEqual(2);
        expect(ageOn(child, late)).toBeLessThan(12);
        expect(birthDateFor({ kind: "CHILD", months: null }, name.toUpperCase(), today)).toBe(child);
      }
    expect(birthDateFor({ kind: null, months: 120 }, "A B", TODAY)).toBe("2016-12-26");
    expect(birthDateFor({ kind: null, months: 14 }, "A B", TODAY)).toBe("2025-10-26");
    expect(ageOn(birthDateFor({ kind: null, months: 132 }, "A B", TODAY), "2027-12-20")).toBe(11);
  });

  it("the names and dates are read without them", () => {
    expect(nameWithoutKind("Child Amina Bello")).toBe("Amina Bello");
    expect(nameWithoutKind("Amina Bello (infant)")).toBe("Amina Bello");
    expect(nameWithoutKind("Amina Bello 10years")).toBe("Amina Bello");
    expect(nameWithoutKind("Child Amina Bello (1 year 2 months)")).toBe("Amina Bello");
    expect(nameWithoutKind("Baby Okafor")).toBe("Baby Okafor");
    expect(withoutAges("Miss A Bello 10years 2 Jan 7am").replace(/\s+/g, " ")).toBe("Miss A Bello 2 Jan 7am");
    expect(withoutAges("B ABV-LOS 02/01/2027 7:30am 08031234567")).toBe("B ABV-LOS 02/01/2027 7:30am 08031234567");
  });
});

describe("a whole request with a child", () => {
  const answer = (passengers: object[]) =>
    ai.mockResolvedValueOnce(JSON.stringify({ airline: "United", origin: "ABV", destination: "LOS", date: new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10), passengers, phone: "08031234567", email: "a@b.com" }));
  const today = new Date(Date.now() + 36e5).toISOString().slice(0, 10);

  it("the age gives the type and a date of birth; nobody is asked about", async () => {
    const text = "United ABV-LOS\nMrs Aisha Bello\nMiss. Barakat Aliyu 10years\nChild Sani Bello\nMaster Umar Bello 1 year 2 month\n08031234567 a@b.com";
    answer([
      { title: "Mrs", gender: "female", fullName: "Aisha Bello", dateOfBirth: null },
      { title: "Miss", gender: "female", fullName: "Barakat Aliyu", dateOfBirth: null },
      { title: null, gender: "male", fullName: "Child Sani Bello", dateOfBirth: null },
      { title: "Master", gender: "male", fullName: "Umar Bello", dateOfBirth: null },
    ]);
    const r = await readBookingRequest(text);
    expect(r.passengers.map((p) => [p.title, p.firstName, p.lastName, p.type])).toEqual([
      ["Mrs", "Aisha", "Bello", undefined],
      ["Miss", "Barakat", "Aliyu", "CHILD"],
      ["Master", "Sani", "Bello", "CHILD"],
      ["Master", "Umar", "Bello", "INFANT"],
    ]);
    expect(ageOn(r.passengers[1]!.dateOfBirth!, today)).toBe(10);
    expect(r.passengers.every((p) => !("written" in p))).toBe(true);
    expect(passengerGap(text, r.passengers)).toBeNull();
  });

  it("a date of birth in the message wins over the word", async () => {
    answer([{ title: "Mrs", gender: "female", fullName: "Aisha Bello", dateOfBirth: null }, { title: "Miss", gender: "female", fullName: "Amina Bello", dateOfBirth: "2020-03-12" }]);
    const r = await readBookingRequest("United ABV-LOS\nMrs Aisha Bello\nMiss Amina Bello child 12/03/2020\n08031234567 a@b.com");
    expect(r.passengers[1]).toMatchObject({ type: "CHILD", dateOfBirth: "2020-03-12" });
  });

  it("works from the plain reader when the AI is down", async () => {
    ai.mockRejectedValueOnce(new Error("down"));
    const r = await readBookingRequest("United ABV-LOS 20/06/27\nMrs Aisha Bello\nMiss Amina Bello child\nMaster Sani Bello 8 months\n08031234567 a@b.com");
    expect(r.passengers.map((p) => [p.firstName, p.lastName, p.type])).toEqual([["Aisha", "Bello", undefined], ["Amina", "Bello", "CHILD"], ["Sani", "Bello", "INFANT"]]);
  });
});

describe("ages missed on a family of four (TDIS, 2026-12-29)", () => {
  const names = ["Mrs Ada Obi", "Miss Amina Obi", "Mr Sani Obi"];
  it.each(["/ 8 years", "= 8yrs", "— 8 years", "{8yrs}", "8yeas", "8 yers", "8ys", "(8)"])("reads %s", (age) => {
    expect(marks(`B Air Peace ABV-PHC 11 Jan 10:10am\nMrs Ada Obi\nMiss Amina Obi ${age}\nMr Sani Obi ${age}\n08031234567`, names)).toEqual(["-", 96, 96]);
  });
  it("a number alone is an age only for Miss or Master", () => {
    expect(marks("Mrs Ada Obi\nMiss Amina Obi 8\nMr Sani Obi 2", names)).toEqual(["-", 96, "-"]);
  });
  it("the surname is only on the parent's line", () => {
    expect(marks("Mrs Ada Obi\nMiss Amina 8yrs\nMaster Sani 6yrs", names)).toEqual(["-", 96, 72]);
    expect(nameWithoutKind("Amina 8yrs")).toBe("Amina");
  });
  it("asks when an age belongs to nobody, and only then", () => {
    const p = (firstName: string, type?: string) => ({ firstName, lastName: "Obi", type });
    const text = "Mrs Ada Obi\nAmina Obi\nSani Obi\n8yrs 6yrs";
    expect(ageGap(text, [p("Ada"), p("Amina"), p("Sani")])).toContain("8yrs, 6yrs");
    expect(ageGap(text, [p("Ada"), p("Amina", "CHILD"), p("Sani", "CHILD")])).toBeNull();
    const again = `${text}\nMrs Ada Obi\nMiss Amina Obi 8yrs\nMaster Sani Obi 6yrs`;
    expect(marks(again, ["Mrs Ada Obi", "Miss Amina Obi", "Master Sani Obi"])).toEqual(["-", 96, 72]);
    expect(ageGap(again, [p("Ada"), p("Amina", "CHILD"), p("Sani", "CHILD")])).toBeNull();
    expect(ageGap(`${text}\nall adults`, [p("Ada"), p("Amina"), p("Sani")])).toBeNull();
    expect(ageGap("Ada Obi 35 years, ABV-LOS 2 Jan 7:30am, 08031234567", [p("Ada")])).toBeNull();
  });
});

describe("a hyphen or an apostrophe in a name (TDIS, 2026-12-31: the reader crashed)", () => {
  it("reads the age beside it", () => {
    const names = ["Miss Joy-blessing Ada Obi", "Mr Chidi O'Neil", "Master Sani Bello-Musa"];
    expect(marks("Miss Joy-blessing Ada OBI\nMr Chidi O'Neil\nMaster Sani Bello-Musa 6years", names)).toEqual(["-", "-", 72]);
    expect(marks("Miss OBI Ada Joy-blessing 8 yrs", [names[0]!])).toEqual([96]); // words in another order
  });

  it("the whole request is read, and a space takes the hyphen's place", async () => {
    ai.mockResolvedValueOnce(JSON.stringify({ airline: "United", origin: "ABV", destination: "LOS", date: new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10), passengers: [{ title: "Miss", gender: "female", fullName: "Joy-blessing Ada OBI", dateOfBirth: null }], phone: "08031234567", email: "a@b.com" }));
    const text = "United ABV-LOS\nMiss Joy-blessing Ada OBI\n08031234567 a@b.com";
    const r = await readBookingRequest(text);
    expect(r.passengers.map((p) => [p.firstName, p.lastName, p.type])).toEqual([["Joy blessing Ada", "OBI", undefined]]);
    expect(passengerGap(text, r.passengers)).toBeNull();
    expect(ageGap(text, r.passengers)).toBeNull();
  });

  it("a surname with a hyphen stays the surname, and its age and NIN are found", async () => {
    ai.mockResolvedValueOnce(JSON.stringify({ airline: "Overland", origin: "LOS", destination: "ILR", date: new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10), passengers: [
      { title: "Mrs", gender: "female", fullName: "Aisha Bello-Musa", dateOfBirth: null },
      { title: "Master", gender: "male", fullName: "Sani Bello-Musa", dateOfBirth: null },
    ], phone: "08031234567", email: "a@b.com" }));
    const text = "Overland LOS-ILR\nMrs Aisha Bello-Musa NIN 345678\nMaster Sani Bello-Musa 6years NIN 456789\n08031234567 a@b.com";
    const r = fillNins(await readBookingRequest(text), text);
    expect(r.passengers.map((p) => [p.firstName, p.lastName, p.type, p.nin])).toEqual([["Aisha", "Bello Musa", undefined, "345678"], ["Sani", "Bello Musa", "CHILD", "456789"]]);
    expect(passengerGap(text, r.passengers)).toBeNull();
  });

  it("somebody left out is still asked about", () => {
    expect(passengerGap("Mr Chidi Okeke\nMiss Joy-blessing Obi", [{ firstName: "Chidi", lastName: "Okeke" }])).toContain("Joy-blessing Obi");
  });
});
