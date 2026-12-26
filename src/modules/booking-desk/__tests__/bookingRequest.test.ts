import { describe, it, expect, jest } from "@jest/globals";

jest.mock("@/modules/travel-assistant/ai/llmClient", () => ({ jsonCompletion: jest.fn() }));
jest.mock("@/lib/prisma", () => ({ prisma: {} }));

import { cleanEmail, comingDate, matchFlightTime, missingDetails, parseClockTime, to12h, type BookingRequest, fixRepeatedSurname, honorificIntoName, sharedSurname } from "../bookingRequest";

describe("comingDate (TDIS, 2026-12-26)", () => {
  it.each([
    ["2026-01-03", "3 Jan", "2027-01-03"],
    ["2025-12-28", "28 Dec", "2026-12-28"],
    ["2026-12-21", "21 Dec", "2026-12-21"], // five days ago: asked about
    ["2026-01-03", "3 Jan 2026", "2026-01-03"], // the year is written
    ["2026-12-28", "28 Dec", "2026-12-28"],
  ])("%s from %s is %s", (read, text, want) => expect(comingDate(read, text, "2026-12-26")).toBe(want));
});

describe("cleanEmail (Air Peace refused \"name@gmail.com.\", TDIS, 2026-12-26)", () => {
  it.each([
    ["name12@example.com.", "name12@example.com"],
    ["name12@example.com,", "name12@example.com"],
    ["(Name12@Example.com)", "name12@example.com"],
    ["*Email:name12@example.com*", "name12@example.com"],
    ["name12@example.com/08000000000", "name12@example.com"],
    ["ada.eze_1+tdis@mail.example.co.uk", "ada.eze_1+tdis@mail.example.co.uk"],
    ["info@web-2.com.ng", "info@web-2.com.ng"],
  ])("%s", (raw, clean) => expect(cleanEmail(raw)).toBe(clean));
});

describe("parseClockTime", () => {
  it.each([
    ["1pm", 13, 0],
    ["1 PM", 13, 0],
    ["13:00", 13, 0],
    ["13 hours", 13, 0],
    ["13hrs", 13, 0],
    ["13 o'clock", 13, 0],
    ["7am", 7, 0],
    ["7 a.m.", 7, 0],
    ["1:30 pm", 13, 30],
    ["12pm", 12, 0],
    ["12am", 0, 0],
    ["07.45", 7, 45],
    ["730", 7, 30],
    ["0730", 7, 30],
    ["7 30", 7, 30],
    ["7 30 pm", 19, 30],
    ["730am", 7, 30],
    ["1930hrs", 19, 30],
    ["7", 7, 0],
  ])("%s", (raw, hour, minute) => {
    expect(parseClockTime(raw)).toEqual({ hour, minute });
  });

  it("refuses nonsense", () => {
    expect(parseClockTime("tomorrow")).toBeNull();
    expect(parseClockTime("25:00")).toBeNull();
  });
});

describe("matchFlightTime", () => {
  const flights = [{ departureTime: "07:00" }, { departureTime: "13:30" }, { departureTime: "14:45" }, { departureTime: "14:05" }];

  it("1 PM matches the 1:30 PM flight", () => {
    expect(matchFlightTime("13:00", flights)).toEqual({ departureTime: "13:30" });
  });

  it("2 PM picks the closest flight in that hour", () => {
    expect(matchFlightTime("14:00", flights)).toEqual({ departureTime: "14:05" });
  });

  it("no flight in the hour -> null", () => {
    expect(matchFlightTime("10:00", flights)).toBeNull();
  });
});

describe("to12h", () => {
  it("formats like the quotes", () => {
    expect(to12h("13:30")).toBe("01:30 PM");
    expect(to12h("07:05")).toBe("07:05 AM");
  });
});

describe("missingDetails", () => {
  const full: BookingRequest = {
    airline: "UNITED",
    airlineText: null,
    origin: "ABV",
    destination: "LOS",
    date: "2099-01-02",
    time: "07:00",
    returnDate: null,
    returnTime: null,
    cabin: "ECONOMY",
    passengers: [{ title: "Mr", firstName: "John", lastName: "Okafor" }],
    phone: "08031234567",
    email: "john@example.com",
  };

  it("nothing missing", () => {
    expect(missingDetails(full, "2099-01-01")).toEqual([]);
  });

  it("asks for the title, phone and email", () => {
    const m = missingDetails({ ...full, passengers: [{ title: null, firstName: "Ada", lastName: "Eze" }], phone: null, email: null }, "2099-01-01");
    expect(m).toEqual(["title (Mr/Mrs/Ms/Miss) for Ada Eze", "phone number", "email address"]);
  });

  it("names the airlines we book when another is asked for", () => {
    const noTitle = [{ title: null, firstName: "Ada", lastName: "Eze" }];
    // ValueJet needs no title (TDIS, 2026-12-26); a child's Master or Miss is still asked.
    expect(missingDetails({ ...full, airline: "VALUEJET", passengers: noTitle }, "2099-01-01")).toEqual([]);
    expect(missingDetails({ ...full, airline: "UNITED", passengers: noTitle }, "2099-01-01")).toEqual(["title (Mr/Mrs/Ms/Miss) for Ada Eze"]);
    expect(missingDetails({ ...full, airline: "VALUEJET", passengers: [...noTitle, { title: null, firstName: "Obi", lastName: "Eze", type: "CHILD", dateOfBirth: "2095-01-01" }] }, "2099-01-01")).toEqual(["Master or Miss for Obi Eze"]);
    const m = missingDetails({ ...full, airline: null, airlineText: "Air Peace" }, "2099-01-01");
    expect(m[0]).toContain("not Air Peace");
  });
});

describe("title from the name", () => {
  it("clearly male is Mr, clearly female is Ms, unsure asks", async () => {
    const { titleFromGender } = await import("../bookingRequest");
    expect(titleFromGender("male")).toBe("Mr");
    expect(titleFromGender("female")).toBe("Ms");
    expect(titleFromGender(null)).toBeNull();
    expect(titleFromGender("unknown")).toBeNull();
  });
});

describe("fixRepeatedSurname", () => {
  it("keeps the surname out of the first name", () => {
    expect(fixRepeatedSurname({ firstName: "AFE Efemesan Theresa", lastName: "Theresa" })).toEqual({ firstName: "Efemesan Theresa", lastName: "AFE" });
    expect(fixRepeatedSurname({ firstName: "John Okafor", lastName: "Okafor" })).toEqual({ firstName: "John", lastName: "Okafor" });
    expect(fixRepeatedSurname({ firstName: "Favour", lastName: "AUDU" })).toEqual({ firstName: "Favour", lastName: "AUDU" });
    expect(fixRepeatedSurname({ firstName: "Efemesan Theresa", lastName: "AFE" })).toEqual({ firstName: "Efemesan Theresa", lastName: "AFE" });
  });
});

describe("honorifics are part of the first name", () => {
  it("moves Professor/Honourable from the title into the first name", () => {
    expect(honorificIntoName({ title: "Mr", rawTitle: "Professor", firstName: "Ibrahim", lastName: "Abbas" })).toEqual({ title: "Mr", firstName: "Professor Ibrahim", lastName: "Abbas" });
    expect(honorificIntoName({ title: "Mr", rawTitle: "Honorable", firstName: "Honorable Sani", lastName: "Ibrahim" })).toEqual({ title: "Mr", firstName: "Honorable Sani", lastName: "Ibrahim" });
  });
  it("keeps real titles as titles", () => {
    expect(honorificIntoName({ title: "Dr", rawTitle: "Dr.", firstName: "Aisha", lastName: "Bello" })).toEqual({ title: "Dr", firstName: "Aisha", lastName: "Bello" });
    expect(honorificIntoName({ title: "Dr", rawTitle: "Doctor", firstName: "Aisha", lastName: "Bello" })).toEqual({ title: "Dr", firstName: "Aisha", lastName: "Bello" });
    expect(honorificIntoName({ title: "Ms", rawTitle: null, firstName: "Aisha", lastName: "Bello" })).toEqual({ title: "Ms", firstName: "Aisha", lastName: "Bello" });
  });
});

describe("ANA written as a code (TDIS, 2026-12-21)", () => {
  const text = "B United\nANA ABV 03 JAN\nAbdullahi Mamudu\n08058058874\nname@example.com";

  it("the plain reader reads ANA ABV as Anambra to Abuja, and ana in lower case as a word", () => {
    const { parseFlightQuery } = jest.requireActual<typeof import("@/modules/travel-assistant/parser/parseFlightQuery")>("@/modules/travel-assistant/parser/parseFlightQuery");
    expect(parseFlightQuery(text)).toMatchObject({ origin: "ANA", destination: "ABV" });
    expect(parseFlightQuery("Ana Bello Lagos 3 Jan")).toMatchObject({ origin: "LOS", destination: null });
  });

  it("with no route from the AI, it is still Anambra to Abuja", async () => {
    const { jsonCompletion } = jest.requireMock<{ jsonCompletion: jest.Mock }>("@/modules/travel-assistant/ai/llmClient");
    jsonCompletion.mockResolvedValueOnce(JSON.stringify({ airline: "United", origin: null, destination: "ABV", passengers: [{ fullName: "Abdullahi Mamudu", gender: "male" }] }) as never);
    const { readBookingRequest } = await import("../bookingRequest");
    expect(await readBookingRequest(text)).toMatchObject({ origin: "ANA", destination: "ABV" });
  });

  it("the same airport both ways: the origin is asked for, not searched", async () => {
    const { jsonCompletion } = jest.requireMock<{ jsonCompletion: jest.Mock }>("@/modules/travel-assistant/ai/llmClient");
    jsonCompletion.mockResolvedValueOnce(JSON.stringify({ airline: "United", origin: "ABV", destination: "ABV", passengers: [{ fullName: "Abdullahi Mamudu", gender: "male" }] }) as never);
    const { readBookingRequest } = await import("../bookingRequest");
    const req = await readBookingRequest("B United\nABV 03 JAN\nAbdullahi Mamudu");
    expect(req.origin).toBeNull();
    expect(missingDetails(req)).toContain("route (from and to)");
  });

  it("a passenger called Peace isn't Air Peace; Air Peace written out is", async () => {
    const { jsonCompletion } = jest.requireMock<{ jsonCompletion: jest.Mock }>("@/modules/travel-assistant/ai/llmClient");
    const { readBookingRequest } = await import("../bookingRequest");
    jsonCompletion.mockResolvedValueOnce(JSON.stringify({ airline: null, origin: "ABV", destination: "LOS", passengers: [{ fullName: "Peace Okafor", title: "Mr" }] }) as never);
    expect((await readBookingRequest("B\nABV LOS 03 JAN\nMr Peace Okafor")).airline).toBeNull();
    jsonCompletion.mockResolvedValueOnce(JSON.stringify({ airline: null, origin: "ABV", destination: "LOS", passengers: [{ fullName: "Peace Okafor", title: "Mr" }] }) as never);
    expect((await readBookingRequest("B air peace\nABV LOS 03 JAN\nMr Peace Okafor")).airline).toBe("AIRPEACE");
    jsonCompletion.mockResolvedValueOnce(JSON.stringify({ airline: null, origin: "ABV", destination: "LOS", passengers: [{ fullName: "Arike Bello", title: "Mrs" }] }) as never);
    expect((await readBookingRequest("B\nABV LOS 03 JAN\nMrs Arike Bello")).airline).toBeNull();
    jsonCompletion.mockResolvedValueOnce(JSON.stringify({ airline: "Arik", origin: "ABV", destination: "LOS", passengers: [{ fullName: "Arike Bello", title: "Mrs" }] }) as never);
    expect((await readBookingRequest("B Arik\nABV LOS 03 JAN\nMrs Arike Bello")).airline).toBe("ARIK");
    jsonCompletion.mockResolvedValueOnce(JSON.stringify({ airline: null, origin: "LOS", destination: "ABV", passengers: [{ fullName: "John Okafor", title: "Mr" }] }) as never);
    expect((await readBookingRequest("B QI 556 LOS ABV 03 JAN\nMr John Okafor")).airline).toBe("IBOM");
  });
});

describe("Future Fare and Biz (TDIS, 2026-12-22)", () => {
  const base = { airline: "AIRPEACE", airlineText: null, origin: "LOS", destination: "ABV", date: "2027-02-01", time: null, returnDate: "2027-02-05", returnTime: null, cabin: "ECONOMY", passengers: [], phone: null, email: null } as never;
  it("travels 10 days after the booking day, Y or J only", async () => {
    const { applyFutureFare, futureFareClass } = await import("../bookingRequest");
    const eco = applyFutureFare(base, "B Air Peace Future Full Fare Economy LOS-ABV Mr Ade BELLO", "2026-12-22");
    expect(eco).toMatchObject({ futureFare: true, date: "2027-01-01", returnDate: null, cabin: "ECONOMY" });
    expect(futureFareClass(eco)).toBe("Y");
    const biz = applyFutureFare(base, "B Arik future fare business LOS-ABV", "2026-12-22");
    expect(biz).toMatchObject({ futureFare: true, cabin: "BUSINESS" });
    expect(futureFareClass(biz)).toBe("J");
    expect(applyFutureFare(base, "B Arik future full fare business", "2026-12-25").date).toBe("2027-01-04");
    expect(applyFutureFare(base, "B Arik LOS-ABV fare for the future trip", "2026-12-22")).toBe(base);
  });
  it("Biz is business", async () => {
    const { cabinFrom } = await import("../bookingRequest");
    expect(cabinFrom(null, "B Air Peace biz LOS ABV")).toBe("BUSINESS");
  });
});

describe("shared surname (TDIS, 2026-12-22)", () => {
  const p = (firstName: string, lastName: string) => ({ firstName, lastName });
  it("a name the passengers share is everyone's surname", () => {
    expect(sharedSurname([p("Ibrahim", "Keshinro"), p("Keshinro", "Gafar")])).toEqual([p("Ibrahim", "Keshinro"), p("Gafar", "Keshinro")]);
    expect(sharedSurname([p("Ada Bello", "Okafor"), p("Chidi", "Bello"), p("Bello", "Ngozi")])).toEqual([p("Ada Okafor", "Bello"), p("Chidi", "Bello"), p("Ngozi", "Bello")]);
  });
  it("changes nothing when no name is shared, or for one passenger", () => {
    const two = [p("Musa", "Ali"), p("John", "Okoro")];
    expect(sharedSurname(two)).toEqual(two);
    expect(sharedSurname([p("Keshinro", "Gafar")])).toEqual([p("Keshinro", "Gafar")]);
  });
  it("only the passengers who have the name", () => {
    expect(sharedSurname([p("Ibrahim", "Keshinro"), p("Keshinro", "Gafar"), p("Musa", "Ali")])).toEqual([p("Ibrahim", "Keshinro"), p("Gafar", "Keshinro"), p("Musa", "Ali")]);
  });
});

describe("the airline read as a passenger (TDIS, 2026-12-23)", () => {
  const text = "Arik\nMiss Bolanle OLUKANNI\nABV-LOS 25 Dec 2030 12:45pm\n08031234567\nbola@example.com";
  const read = async (passengers: unknown[], message = text) => {
    const { jsonCompletion } = jest.requireMock<{ jsonCompletion: jest.Mock }>("@/modules/travel-assistant/ai/llmClient");
    jsonCompletion.mockResolvedValueOnce(JSON.stringify({ airline: "Arik", origin: "ABV", destination: "LOS", date: "2030-12-25", passengers }) as never);
    const { readBookingRequest } = await import("../bookingRequest");
    return readBookingRequest(message);
  };
  const her = { title: "Miss", firstName: "Bolanle", lastName: "OLUKANNI" };

  it("beside the real passenger, or in place of them", async () => {
    for (const people of [
      [{ title: "Miss", fullName: "Arik" }, { title: "Miss", fullName: "Bolanle OLUKANNI" }],
      [{ title: "Miss", fullName: "Arik" }],
      [{ title: null, fullName: "Arik Air" }],
    ]) {
      const r = await read(people);
      expect(r.airline).toBe("ARIK");
      expect(r.passengers).toEqual([expect.objectContaining(her)]);
      expect(missingDetails(r)).toEqual([]);
    }
  });

  it("keeps people whose names only look like an airline's", async () => {
    const people = [{ title: "Mr", fullName: "Peace United" }, { title: "Mr", fullName: "Arik" }];
    const r = await read(people, "Arik ABV-LOS, Mr Peace United and Mr Arik");
    expect(r.passengers).toHaveLength(2);
  });
});

describe("a title written before the name (TDIS, 2026-12-24)", () => {
  const text = "B\nLagos to abuja today\nArik 4:40pm\n\nMiss Olushola Ijanusi -(ECONOMY)\n\nMiss Angel Osumade -(ECONOMY)\n08052270000\nname@example.com";

  it("is used even when the AI leaves it out", async () => {
    const { jsonCompletion } = jest.requireMock<{ jsonCompletion: jest.Mock }>("@/modules/travel-assistant/ai/llmClient");
    const passengers = [{ title: "Miss", fullName: "Olushola Ijanusi", gender: null }, { title: null, fullName: "Angel Osumade", gender: null }];
    jsonCompletion.mockResolvedValueOnce(JSON.stringify({ airline: "Arik", origin: "LOS", destination: "ABV", date: "2099-12-24", time: "4:40pm", passengers, phone: "08052270000", email: "name@example.com" }) as never);
    const { readBookingRequest } = await import("../bookingRequest");
    const req = await readBookingRequest(text);
    expect(req.passengers.map((p) => p.title)).toEqual(["Miss", "Miss"]);
    expect(missingDetails(req)).toEqual([]);
  });

  it("belongs to that passenger only", async () => {
    const { titleBeforeName } = await import("../bookingRequest");
    expect(titleBeforeName({ fullName: "Angel Osumade" }, "Mr John Obi\nAngel Osumade")).toBeNull();
    expect(titleBeforeName({ fullName: "Angel Osumade" }, "Mr John Obi, *Mrs. ANGEL  OSUMADE*")).toBe("Mrs");
    expect(titleBeforeName({ fullName: "Angel" }, "Miss Angela Osumade")).toBeNull();
  });
});
