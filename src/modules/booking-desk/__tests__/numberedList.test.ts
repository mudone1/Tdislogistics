import { onlyTime, readBookingRequest, titledLines, withMissedFromList } from "../bookingRequest";
import { readCabinRequests } from "../cabinSplit";

const mockAi = jest.fn();
jest.mock("@/modules/travel-assistant/ai/llmClient", () => ({ jsonCompletion: (...a: unknown[]) => mockAi(...a) }));

// Two cabins, each with a numbered list (TDIS, 2026-12-30). Made-up names.
const TEXT = `Arik
Los abv 2nd January 13:45 business class
1. Mr BAKARE SULE
2. Mrs Halima SULE Amina Garba
Arik
Los abv 2nd January 13:45 Economy
1. Miss MENSAH gifty
2. Miss BOATENG Regina
3. Miss BAKARE SULE Zainab Bola (child)
4. Miss BAKARE SULE Rukayat Sade (child)
ada@example.com
+234 803 123 4567`;

describe("numbered passengers", () => {
  beforeEach(() => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
    mockAi.mockReset().mockRejectedValue(new Error("no AI"));
  });

  it("are all read when the AI doesn't answer: a booking per cabin, with the time", async () => {
    const parts = await readCabinRequests({ text: TEXT });
    expect(parts?.map((p) => [p.airline, p.cabin, p.origin, p.destination, p.time, p.passengers.length])).toEqual([
      ["ARIK", "BUSINESS", "LOS", "ABV", "13:45", 2],
      ["ARIK", "ECONOMY", "LOS", "ABV", "13:45", 4],
    ]);
    expect(parts![1]!.passengers.filter((p) => p.type === "CHILD")).toHaveLength(2);
    expect((await readBookingRequest(TEXT)).passengers).toHaveLength(6);
  });
  it("any way of numbering", () => {
    expect(titledLines("1. Mr John Okafor\n2) Mrs Ada Bello\n3.Miss Joy Obi\n• Dr Musa Ali\n- Ms Eno Udo\n12 Jan\n1. bags")).toHaveLength(5);
  });
  it("one the AI left out is put back", async () => {
    const said = [["Miss", "MENSAH gifty"], ["Miss", "BOATENG Regina"], ["Miss", "BAKARE SULE Zainab Bola"]].map(([title, fullName]) => ({ title, gender: "female", fullName, femaleNames: [], dateOfBirth: null }));
    mockAi.mockResolvedValue(JSON.stringify({ airline: "Arik", origin: "LOS", destination: "ABV", cabin: "economy", passengers: said }));
    const r = await readBookingRequest(TEXT.slice(TEXT.lastIndexOf("Arik")));
    expect(r.passengers).toHaveLength(4);
    expect(r.passengers.map((p) => p.firstName).join(" ")).toContain("Rukayat");
  });
  it("nobody is added when the AI joined two names, read everyone, or the line isn't numbered", () => {
    const list = "1. Mr John Okafor\n2. Mrs Ada Bello";
    const joined = [{ fullName: "John Okafor Ada Bello" }];
    expect(withMissedFromList(joined, list)).toBe(joined);
    const both = [{ fullName: "John Okafor" }, { fullName: "Ada Bello" }];
    expect(withMissedFromList(both, list)).toBe(both);
    const one = [{ fullName: "John Okafor" }];
    expect(withMissedFromList(one, "Mr John Okafor\nContact Mrs Ada Bello")).toBe(one);
  });
  it("the time only when one is written", () => {
    expect(onlyTime("LOS ABV 2 Jan 1:45pm")).toBe("13:45");
    expect(onlyTime("2nd January 13:45 business\n2nd January 13:45 economy")).toBe("13:45");
    expect(onlyTime("7am or 9am")).toBeNull();
    expect(onlyTime("LOS ABV 2.01.2027 08031234567")).toBeNull();
  });
});
