import { describe, expect, it } from "@jest/globals";
import { loadSlots, mergeEntitiesIntoSlots } from "../ConversationOrchestrator";
import { emptyChatEntities } from "../../core/types";

// Private chat: the AI gives the title apart from the name (TDIS, 2027-01-02).
const read = (message: string, title: string | null, fullName: string, more: { title: string | null; fullName: string }[] = []) => {
  const slots = loadSlots({ slots: null });
  const entities = {
    ...emptyChatEntities(),
    passengerTitle: title,
    passengerFullName: fullName,
    passengerGenderGuess: "male" as const,
    additionalPassengers: more.map((p) => ({ ...p, genderGuess: "male" as const, type: "ADULT" as const, dateOfBirth: null })),
  };
  mergeEntitiesIntoSlots(slots, { entities } as unknown as Parameters<typeof mergeEntitiesIntoSlots>[1], message);
  return slots;
};
const names = (s: ReturnType<typeof read>) => `${s.passengerFirstName}/${s.passengerLastName}`;

describe("surname in capitals, private chat", () => {
  it("Igwe is the surname however the AI reads it", () => {
    for (const [title, full] of [["IGWE", "Peter Musa"], ["Igwe", "Peter Musa"], [null, "IGWE Peter Musa"], ["Mr", "Igwe Peter Musa"], ["Igwe", "IGWE Peter Musa"]] as const) {
      const s = read("book for IGWE Peter Musa", title, full);
      expect(names(s)).toBe("Peter Musa/IGWE");
      expect(s.passengerTitle).toBe(title === "Mr" ? "Mr" : null);
    }
  });
  it("the other passengers too", () => {
    const s = read("Mr Musa BELLO\nIGWE Peter Musa", "Mr", "Musa BELLO", [{ title: "IGWE", fullName: "Peter Musa" }]);
    expect(s.additionalPassengers?.map((p) => `${p.title} ${p.firstName}/${p.lastName}`)).toEqual(["Mr Peter Musa/IGWE"]);
  });
  it("Justice in capitals is the surname only when no other name is", () => {
    expect(names(read("JUSTICE Peter Musa", "JUSTICE", "Peter Musa"))).toBe("Peter Musa/JUSTICE");
    const s = read("JUSTICE Peter BELLO", "JUSTICE", "Peter BELLO");
    expect([s.passengerTitle, names(s)]).toEqual(["JUSTICE", "Peter/BELLO"]);
  });
  it("titles stay titles, hyphens go", () => {
    const s = read("Chief Peter OBI-UDO", "Chief", "Peter OBI-UDO");
    expect([s.passengerTitle, names(s)]).toEqual(["Chief", "Peter/OBI UDO"]);
  });
});
