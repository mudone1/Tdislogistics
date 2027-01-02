import { describe, it, expect, jest, beforeEach } from "@jest/globals";
import { readBookingRequest } from "../bookingRequest";
import { caseAsWritten, splitPassengerName } from "../passengerName";
import { splitPassengerName as privateChatSplit } from "../../travel-assistant/nameFormat";

const mockAi = jest.fn<(...a: unknown[]) => Promise<string>>();
jest.mock("@/modules/travel-assistant/ai/llmClient", () => ({ jsonCompletion: (...a: unknown[]) => mockAi(...a) }));

const AIRLINES = ["UNITED", "XEJET", "RANO", "ENUGU", "VALUEJET", "OVERLAND", "AIRPEACE", "AERO", "IBOM", "ARIK"] as const;

// The names in capitals are the surname, one or more, wherever they stand (TDIS, 2026-12-30).
describe("surname in capitals", () => {
  beforeEach(() => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });
  it("on every airline, in any position", () => {
    const cases: [string, string, string][] = [
      ["BELLO Musa Tunde", "Musa Tunde", "BELLO"],
      ["Musa BELLO Tunde", "Musa Tunde", "BELLO"],
      ["Musa Tunde BELLO", "Musa Tunde", "BELLO"],
      ["BAKARE SULE Zainab Bola", "Zainab Bola", "BAKARE SULE"],
      ["Zainab BAKARE SULE", "Zainab", "BAKARE SULE"],
      ["BAKARE Zainab Bola SULE", "Zainab Bola", "BAKARE SULE"],
      ["Musa, BELLO", "Musa", "BELLO"],
      ["Bello Musa BELLO", "Musa", "BELLO"],
      ["Chief Emeka OBI-UDO", "Chief Emeka", "OBI-UDO"],
    ];
    for (const airline of AIRLINES)
      for (const [fullName, firstName, lastName] of cases)
        for (const title of ["Mr", "Miss"]) expect(splitPassengerName({ fullName, airline, title, gender: title === "Miss" ? "female" : "male", femaleNames: ["Zainab", "Bola", "Bakare"] })).toEqual({ firstName, lastName });
  });
  it("a family keeps both capital names, with and without the AI", async () => {
    const list = "1. Miss BAKARE SULE Zainab Bola (child)\n2. Miss BAKARE SULE Rukayat Sade (child)\n3. Mr Tunde BAKARE SULE";
    const people = [["Bakare Sule Zainab Bola"], ["Bakare Sule Rukayat Sade"], ["Tunde Bakare Sule"]].map(([fullName]) => ({ title: null, gender: null, fullName, femaleNames: [], dateOfBirth: null }));
    for (const airline of ["Arik", "United", "ValueJet"]) {
      for (const answer of [null, JSON.stringify({ airline, passengers: people })]) {
        mockAi.mockReset();
        if (answer) mockAi.mockResolvedValue(answer);
        else mockAi.mockRejectedValue(new Error("no AI"));
        const r = await readBookingRequest(`${airline}\nLOS ABV 2 Jan 1pm\n${list}`);
        expect(r.passengers.map((p) => `${p.firstName}/${p.lastName}`)).toEqual(["Tunde/BAKARE SULE", "Zainab Bola/BAKARE SULE", "Rukayat Sade/BAKARE SULE"]);
      }
    }
  });
  // "Igwe" was on the list of titles, so it was never taken for the surname (TDIS, 2027-01-02).
  it("a surname that is also a title", async () => {
    for (const airline of AIRLINES) {
      const split = (fullName: string) => splitPassengerName({ fullName, airline, title: "Mr", gender: "male", femaleNames: [] });
      expect(split("IGWE Peter Musa")).toEqual({ firstName: "Peter Musa", lastName: "IGWE" });
      expect(split("Chief IGWE Peter")).toEqual({ firstName: "Chief Peter", lastName: "IGWE" });
      expect(split("JUSTICE Peter Musa")).toEqual({ firstName: "Peter Musa", lastName: "JUSTICE" });
      expect(split("Justice Peter BELLO")).toEqual({ firstName: "Justice Peter", lastName: "BELLO" });
      expect(split("JUSTICE Peter BELLO")).toEqual({ firstName: "JUSTICE Peter", lastName: "BELLO" });
      expect(split("CHIEF Peter BELLO")).toEqual({ firstName: "CHIEF Peter", lastName: "BELLO" });
    }
    expect(splitPassengerName({ fullName: "Peter Igwe", airline: "UNITED", title: null, gender: null })).toEqual({ firstName: "Peter", lastName: "Igwe" });
    expect(splitPassengerName({ fullName: "Igwe Peter", airline: "VALUEJET", title: null, gender: null })).toEqual({ firstName: "Peter", lastName: "Igwe" });
  });
  it("however the AI reads it", async () => {
    const answers = [
      { title: null, fullName: "IGWE Peter Musa" },
      { title: "Mr", fullName: "Igwe Peter Musa" },
      { title: "IGWE", fullName: "Peter Musa" },
      { title: "Igwe", fullName: "IGWE Peter Musa" },
    ];
    for (const airline of ["Enugu Air", "United", "XeJet", "Rano Air", "ValueJet", "Overland", "Air Peace", "Aero", "Ibom Air", "Arik"])
      for (const a of answers) {
        mockAi.mockReset();
        mockAi.mockResolvedValue(JSON.stringify({ airline, passengers: [{ gender: "male", femaleNames: [], dateOfBirth: null, ...a }] }));
        const r = await readBookingRequest(`${airline}\nLOS ABV 2 Jan 1pm\nIGWE Peter Musa`);
        expect(r.passengers.map((p) => [p.title, p.firstName, p.lastName])).toEqual([["Mr", "Peter Musa", "IGWE"]]);
      }
  });
  it("the capitals come from the passenger's own line, whatever order the AI gives", () => {
    expect(caseAsWritten("Zainab Bola Bakare", "Mrs Aisha Bola\nMiss BAKARE Zainab Bola\nMr BOLA Musa")).toBe("Zainab Bola BAKARE");
  });
  it("private chat too", () => {
    expect(privateChatSplit("BAKARE SULE Zainab")).toEqual({ firstName: "Zainab", lastName: "BAKARE SULE" });
    expect(privateChatSplit("Musa BELLO tunde")).toEqual({ firstName: "Musa Tunde", lastName: "BELLO" });
    expect(privateChatSplit("MUSA TUNDE BELLO")).toEqual({ firstName: "Musa Tunde", lastName: "BELLO" });
  });
});
