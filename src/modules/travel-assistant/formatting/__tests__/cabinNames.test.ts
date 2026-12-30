import { describe, it, expect } from "@jest/globals";
import { formatLeg, requestedCabins } from "../formatFlightResults";
import { cabinLabel, plainLetters } from "../cabinFonts";
import { cabinsIn, splitCabins } from "../../../booking-desk/cabinSections";
import type { FareClassOption, FlightOption, FlightSearchResult } from "../../core/types";

const fare = (name: string, amount: number, seatsLeft: number): FareClassOption => ({ name, fare: amount, currency: "NGN", soldOut: false, seatsLeft, refundPolicy: null, baggage: null });
const flight = (airline: string, dep: string, fareClasses: FareClassOption[]): FlightOption => ({
  airline, flightNumber: null, departureTime: dep, arrivalTime: null, date: "2027-01-16", durationMinutes: 60, fare: null, currency: "NGN", seatStatus: null, fareClasses, raw: "",
});
const leg = (...options: FlightOption[]): FlightSearchResult => ({ query: { origin: "ABV", destination: "LOS", date: "2027-01-16" } as FlightSearchResult["query"], options, searchedAt: "" });
const both = flight("Air Peace", "07:00", [fare("Economy", 98000, 9), fare("Business", 210000, 4)]);
const ecoOnly = flight("ValueJet", "08:30", [fare("Economy", 95000, 3)]);
const all = requestedCabins("Show all cabins.");

describe("cabin names in a quote with several cabins", () => {
  it("Q all: economy is named like business, each in its own font", () => {
    const text = formatLeg(leg(both, ecoOnly), { boldAirlineNames: true, cabins: all });
    expect(text).toContain("𝗘𝗰𝗼𝗻𝗼𝗺𝘆 | 07:00 AM @98,000 | 9 seats left\n𝐁𝐔𝐒𝐈𝐍𝐄𝐒𝐒 | 07:00 AM @210,000 | 4 seats left");
    expect(text).toContain("𝗘𝗰𝗼𝗻𝗼𝗺𝘆 | 08:30 AM @95,000 | 3 seats left");
    expect(new Set(["Economy", "Premium Eco", "Business"].map(cabinLabel)).size).toBe(3);
    expect(cabinLabel("Premium Eco")).toBe("𝙋𝙧𝙚𝙢𝙞𝙪𝙢 𝙀𝙘𝙤𝙣𝙤𝙢𝙮");
  });
  it("Q all with only economy on sale still names it; a plain Q doesn't", () => {
    expect(formatLeg(leg(ecoOnly), { cabins: all })).toContain("𝗘𝗰𝗼𝗻𝗼𝗺𝘆 | 08:30 AM");
    expect(formatLeg(leg(ecoOnly), { cabins: ["Economy"] })).toBe("ValueJet\n\n08:30 AM @95,000 | 3 seats left");
  });
  it("read back by the bot in ordinary letters, a new search keeps every cabin", () => {
    const back = plainLetters(formatLeg(leg(both), { cabins: all }));
    expect(back).toContain("Economy | 07:00 AM @98,000");
    expect(back).toContain("BUSINESS | 07:00 AM @210,000");
    expect(requestedCabins(back)).toEqual(["Economy", "Business"]);
    expect(plainLetters("Mr José Òkafor 😀 ₦5")).toBe("Mr José Òkafor 😀 ₦5");
  });
  it("a tagged price list isn't taken for passengers in two cabins; names under their own line are", () => {
    const back = plainLetters(formatLeg(leg(both), { cabins: all }));
    expect(cabinsIn(back)).toEqual(["BUSINESS"]);
    expect(splitCabins(`Mr John Okafor\n${back}`)).toBeNull();
    const split = splitCabins("ABV LOS 16 Jan\nEconomy | 07:00 AM @98,000\nMr John Okafor\nBusiness | 07:00 AM @210,000\nMrs Ada Bello");
    expect(split?.sections.map((s) => s.cabin)).toEqual(["ECONOMY", "BUSINESS"]);
  });
});
