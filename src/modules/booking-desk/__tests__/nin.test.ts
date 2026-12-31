import { beforeEach, describe, expect, it, jest } from "@jest/globals";

const seen: string[] = [];
let answer: object = {};
jest.mock("@/modules/travel-assistant/ai/llmClient", () => ({ jsonCompletion: async (m: { content: string }[]) => { seen.push(m[1]!.content); return JSON.stringify(answer); } }));
jest.mock("@/modules/booking-desk/internalAuth", () => ({ bookingDeskAuthorized: () => true, unauthorized: () => Response.json({}, { status: 401 }) }));
import { fillNins, withoutNins } from "../nin";
import { missingDetails, type BookingRequest } from "../bookingRequest";
import { POST } from "@/app/api/assistant/booking-desk/request/route";

const john = { title: "Mr", firstName: "John", lastName: "OKAFOR" };
const ada = { title: "Mrs", firstName: "Ada", lastName: "OKAFOR" };
const request = (...passengers: BookingRequest["passengers"]): BookingRequest => ({ airline: "OVERLAND", airlineText: null, origin: "LOS", destination: "ILR", date: "2027-01-03", time: "09:00", returnDate: null, returnTime: null, cabin: "ECONOMY", passengers, phone: "08012345678", email: "a@b.com" });
const nins = (text: string, ...p: BookingRequest["passengers"]) => fillNins(request(...(p.length ? p : [john])), text).passengers.map((x) => x.nin);
const head = "B overland los ilr 3 Jan 9am\n";
const tail = "\n08012345678 a@b.com";

describe("Overland NIN (TDIS, 2026-12-31)", () => {
  it.each([
    "Mr John OKAFOR NIN 12345345678", "Mr John OKAFOR NIN: 345678", "Mr John OKAFOR\nnin no. 1234 534 5678", "Mr John OKAFOR 12345345678",
    "Mr John OKAFOR 345678", "Mr John OKAFOR\n345678", "Mr John OKAFOR\n12345345678", "Mr John OKAFOR N.I.N - 345 678", "Mr John OKAFOR 345678 (NIN)",
    "Mr John OKAFOR\nLast 6 digits of NIN: 345678", "NIN 12345345678 Mr John OKAFOR", "Mr John OKAFOR DOB 04/05/1985 345678", "National ID number 12345345678\nMr John OKAFOR",
  ])("reads %j", (line) => {
    expect(nins(head + line + tail)).toEqual(["345678"]);
    const rest = withoutNins(head + line + tail);
    expect(rest).not.toMatch(/345 ?678(?!\d* a@b)/);
    expect(rest).toContain("08012345678 a@b.com");
    expect(rest).toContain("John OKAFOR");
  });
  it("a phone, price, travel date or wrong length is never one", () => {
    for (const t of ["08012345678", "0801 234 5678", "+2348012345678", "₦250000", "fare 250000", "030127", "03/01/2027", "NIN 12345", "NIN:\n08012345678", "NIN 0801 234 5678", "NIN 1234567890"]) expect(nins(`${head}Mr John OKAFOR\n${t}`)).toEqual([undefined]);
  });
  it("each passenger gets their own", () => {
    expect(nins(`${head}Mr John OKAFOR NIN 12345111111\nMrs Ada OKAFOR NIN 12345222222${tail}`, john, ada)).toEqual(["111111", "222222"]);
    expect(nins(`${head}Mr John OKAFOR\nNIN 111111\nMrs Ada OKAFOR\nNIN 222222${tail}`, john, ada)).toEqual(["111111", "222222"]);
    expect(nins(`${head}Mr John OKAFOR\nMrs Ada OKAFOR${tail}\n111111\n222222`, john, ada)).toEqual(["111111", "222222"]);
    expect(nins(`${head}Mr John OKAFOR 111111, Mrs Ada OKAFOR 222222`, john, ada)).toEqual(["111111", "222222"]);
    expect(nins(`${head}111111 Mr John OKAFOR\n222222 Mrs Ada OKAFOR`, john, ada)).toEqual(["111111", "222222"]);
    expect(nins(`${head}Mr John OKAFOR\nMrs Ada OKAFOR${tail}\nAda 222222\nJohn 111111`, john, ada)).toEqual(["111111", "222222"]);
  });
  it("one NIN for two people isn't guessed; a later one for the same person wins", () => {
    expect(nins(`${head}Mr John OKAFOR\nMrs Ada OKAFOR\n111111`, john, ada)).toEqual([undefined, undefined]);
    expect(nins(`${head}Mr John OKAFOR 111111\nMrs Ada OKAFOR\n222222`, john, ada)).toEqual(["111111", "222222"]);
    expect(nins(`${head}Mr John OKAFOR 111111\n333333`)).toEqual(["333333"]);
  });
  it("asked for on Overland only, and not for an infant", () => {
    expect(missingDetails(request(john), "2026-12-31")).toEqual(["last 6 digits of NIN for John OKAFOR"]);
    expect(missingDetails(request({ ...john, nin: "345678" }), "2026-12-31")).toEqual([]);
    expect(missingDetails({ ...request(john), airline: "ARIK" }, "2026-12-31")).toEqual([]);
    expect(missingDetails(request({ ...john, nin: "345678" }, { title: "Miss", firstName: "Baby", lastName: "OKAFOR", type: "INFANT", dateOfBirth: "2026-01-01" }), "2026-12-31")).toEqual([]);
  });
  it("other airlines: only a number marked NIN is taken out", () => {
    expect(withoutNins("B arik abv los 3 Jan\nMr John OKAFOR NIN 12345345678\n345678")).toBe("B arik abv los 3 Jan\nMr John OKAFOR \n345678");
  });
});

describe("the whole request", () => {
  const day = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
  const ask = async (body: object) => (await POST(new Request("http://x", { method: "POST", body: JSON.stringify(body) }))).json();
  beforeEach(() => {
    seen.length = 0;
    answer = { airline: "Overland", origin: "LOS", destination: "ILR", date: day, time: "9am", passengers: [{ title: "Mr", gender: "male", fullName: "John OKAFOR", femaleNames: [] }], phone: "08012345678", email: "a@b.com" };
  });
  const text = `B overland los ilr ${day} 9am\nMr John OKAFOR${tail}`;
  it("asks for the NIN, then takes the 6 digits sent alone; the AI never sees it", async () => {
    expect(await ask({ text })).toMatchObject({ status: "missing", missing: ["last 6 digits of NIN for John OKAFOR"] });
    expect(await ask({ text: `${text}\n345678` })).toMatchObject({ status: "ready", request: { phone: expect.stringContaining("8012345678"), passengers: [{ nin: "345678" }] } });
    expect(await ask({ text: `${text}\nNIN 12345345678` })).toMatchObject({ status: "ready", request: { passengers: [{ nin: "345678" }] } });
    expect(seen.join()).not.toMatch(/345678(?! a@b)(?<!08012345678)/);
  });
  it("sent as a change to an earlier request", async () => {
    expect(await ask({ text, changes: "12345345678" })).toMatchObject({ status: "ready", request: { passengers: [{ nin: "345678" }] } });
  });
});
