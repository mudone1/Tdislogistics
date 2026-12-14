import { describe, it, expect } from "@jest/globals";
import { caseAsWritten, splitPassengerName } from "../passengerName";

const split = (fullName: string, airline: Parameters<typeof splitPassengerName>[0]["airline"], extra: Partial<Parameters<typeof splitPassengerName>[0]> = {}) =>
  splitPassengerName({ fullName, airline, title: null, gender: null, ...extra });

describe("splitPassengerName — TDIS rules", () => {
  it("United / XeJet / Rano / Enugu: 2 names", () => {
    expect(split("John Okafor", "UNITED")).toEqual({ firstName: "John", lastName: "Okafor" });
  });
  it("United etc.: 3 names -> first two first name, third last name (none dropped)", () => {
    expect(split("Chinedu Emeka Okafor", "ENUGU")).toEqual({ firstName: "Chinedu Emeka", lastName: "Okafor" });
  });
  it("United etc.: 4 names -> first two / last two", () => {
    expect(split("Chinedu Emeka Okafor Nwosu", "XEJET")).toEqual({ firstName: "Chinedu Emeka", lastName: "Okafor Nwosu" });
  });
  it("United etc.: 5 names -> first three / last two", () => {
    expect(split("Abu Bakar Sadiq Musa Bello", "RANO")).toEqual({ firstName: "Abu Bakar Sadiq", lastName: "Musa Bello" });
  });
  it("ValueJet: 2 names -> the first is the surname", () => {
    expect(split("Okafor John", "VALUEJET")).toEqual({ firstName: "John", lastName: "Okafor" });
  });
  it("ValueJet: 3 names -> first is the surname, the other two first name", () => {
    expect(split("Okafor Chinedu Emeka", "VALUEJET")).toEqual({ firstName: "Chinedu Emeka", lastName: "Okafor" });
  });
  it("ValueJet: 4 names -> first two surname, last two first name", () => {
    expect(split("Okafor Nwosu Chinedu Emeka", "VALUEJET")).toEqual({ firstName: "Chinedu Emeka", lastName: "Okafor Nwosu" });
  });
  it("capitals win on every airline, wherever they stand", () => {
    expect(split("Esther OGECHI Ifejikalu", "UNITED")).toEqual({ firstName: "Esther Ifejikalu", lastName: "OGECHI" });
    expect(split("Chinedu Emeka OKAFOR", "VALUEJET")).toEqual({ firstName: "Chinedu Emeka", lastName: "OKAFOR" });
    expect(split("AFE Efemesan Theresa", "ENUGU")).toEqual({ firstName: "Efemesan Theresa", lastName: "AFE" });
  });
  it("every name in capitals is no signal: position decides", () => {
    expect(split("CHINEDU EMEKA OKAFOR", "UNITED")).toEqual({ firstName: "CHINEDU EMEKA", lastName: "OKAFOR" });
  });
  it("comma: the part before it is the surname", () => {
    expect(split("Okafor, Chinedu Emeka", "UNITED")).toEqual({ firstName: "Chinedu Emeka", lastName: "Okafor" });
  });
  it("a woman: her female names first, the male name last, without capitals", () => {
    expect(split("Ibrahim Aisha", "UNITED", { title: "Mrs", femaleNames: ["Aisha"] })).toEqual({ firstName: "Aisha", lastName: "Ibrahim" });
    expect(split("Ibrahim Aisha Fatima", "VALUEJET", { title: "Miss", femaleNames: ["Aisha", "Fatima"] })).toEqual({ firstName: "Aisha Fatima", lastName: "Ibrahim" });
    expect(split("Esther Ogechi Ifejikalu", "UNITED", { gender: "female", femaleNames: ["Esther", "Ogechi"] })).toEqual({ firstName: "Esther Ogechi", lastName: "Ifejikalu" });
  });
  it("capitals beat the women's rule", () => {
    expect(split("AISHA Ibrahim", "UNITED", { title: "Mrs", femaleNames: ["Aisha"] })).toEqual({ firstName: "Ibrahim", lastName: "AISHA" });
  });
  it("a man is never moved by the women's rule", () => {
    expect(split("Ibrahim Aisha Musa", "UNITED", { title: "Mr", gender: "male", femaleNames: ["Aisha"] })).toEqual({ firstName: "Ibrahim Aisha", lastName: "Musa" });
  });
  it("honorifics stay at the front of the first name", () => {
    expect(split("Chief Emeka Obi", "UNITED")).toEqual({ firstName: "Chief Emeka", lastName: "Obi" });
    expect(split("Alhaji Bello Sani Musa", "VALUEJET")).toEqual({ firstName: "Alhaji Sani Musa", lastName: "Bello" });
  });
  it("never drops a name", () => {
    for (const airline of ["UNITED", "VALUEJET"] as const) {
      for (const n of ["A b", "Aa Bb Cc", "Aa Bb Cc Dd", "Aa Bb Cc Dd Ee"]) {
        const r = split(n, airline);
        expect(`${r.firstName} ${r.lastName}`.split(" ").sort()).toEqual(n.split(" ").sort());
      }
    }
  });
});

describe("caseAsWritten", () => {
  it("takes each word's capitals from the customer's message", () => {
    expect(caseAsWritten("Esther Ogechi Ifejikalu", "B United LOS-ABV, Mrs Esther Ogechi IFEJIKALU 0803")).toBe("Esther Ogechi IFEJIKALU");
  });
});
