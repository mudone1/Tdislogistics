import { describe, it, expect, jest } from "@jest/globals";
import { airlineOfCode, parseIssuedTicketJson } from "../issuedTicket";

jest.mock("@/lib/prisma", () => ({ prisma: {} }));
jest.mock("@/modules/travel-assistant/ai/llmClient", () => ({ visionJsonCompletion: jest.fn() }));

// Model replies for the screenshots staff sent (United, Enugu Air, XeJet,
// Rano Air, both ValueJet styles) and for a hold that isn't issued.
describe("parseIssuedTicketJson", () => {
  it("United / Enugu / XeJet / Rano: PNR and the invoice price", () => {
    expect(parseIssuedTicketJson('{"issued":true,"pnr":"AGXLQO","passengers":["AKINBOBOYE AKINYEMI"],"amount":231000,"currency":"NGN"}')).toEqual({
      pnr: "AGXLQO",
      passengers: ["AKINBOBOYE AKINYEMI"],
      amount: 231000,
      currency: "NGN",
    });
    expect(parseIssuedTicketJson('{"issued":true,"pnr":"ABF97M","passengers":["ADELEKEOBAFEMI ODUWAYE"],"amount":"185000.01","currency":"NGN"}')?.amount).toBe(185000.01);
    expect(parseIssuedTicketJson('```json\n{"issued":true,"pnr":"ab5xg5","passengers":["LAWAL LUKMAN"],"amount":"226,301","currency":"ngn"}\n```')).toEqual({
      pnr: "AB5XG5",
      passengers: ["LAWAL LUKMAN"],
      amount: 226301,
      currency: "NGN",
    });
  });

  it("ValueJet, both styles", () => {
    expect(parseIssuedTicketJson('{"issued":true,"pnr":"VFHACX","passengers":["AMOR NTAMI ERNEST"],"amount":262500,"currency":"NGN"}')?.pnr).toBe("VFHACX");
    expect(parseIssuedTicketJson('{"issued":true,"pnr":"YZACNO","passengers":["WILLEM VAN RENSBURG"],"amount":"NGN542000.00","currency":"NGN"}')).toMatchObject({
      pnr: "YZACNO",
      amount: 542000,
    });
  });

  it("not issued, or no readable PNR: nothing to record", () => {
    expect(parseIssuedTicketJson('{"issued":false,"pnr":"AGXP5F","passengers":[],"amount":null,"currency":null}')).toBeNull();
    expect(parseIssuedTicketJson('{"issued":true,"pnr":null,"passengers":["X"],"amount":1000}')).toBeNull();
    expect(parseIssuedTicketJson('{"issued":true,"pnr":"123456","amount":1000}')).toBeNull();
    expect(parseIssuedTicketJson("not json")).toBeNull();
  });
});

describe("reading a hold for R / open tkt", () => {
  it("anyStatus keeps the PNR of a booking still on hold", () => {
    const raw = '{"issued":false,"airline":"ENUGU","pnr":"ABC12D","passengers":[],"amount":null,"currency":null,"surnames":["MARSHALL"],"flights":[{"from":"ENU","to":"ABV","date":"2026-12-14","time":"9:05"}]}';
    expect(parseIssuedTicketJson(raw)).toBeNull();
    expect(parseIssuedTicketJson(raw, { anyStatus: true })).toMatchObject({ pnr: "ABC12D", airline: "ENUGU", surnames: ["MARSHALL"], flights: [{ from: "ENU", to: "ABV", time: "09:05" }] });
  });
});

describe("Air Peace, Aero, Ibom and Arik tickets (TDIS, 2026-12-23)", () => {
  const read = (over: object) => parseIssuedTicketJson(JSON.stringify({ issued: false, airline: null, pnr: "1L77AK", passengers: [], ...over }), { anyStatus: true })?.airline;
  it("knows them by name or by the printed code", () => {
    expect(read({ airlineCode: "P4" })).toBe("AIRPEACE");
    expect(read({ airlineCode: "W3 725" })).toBe("ARIK");
    expect(read({ airline: "AIR PEACE" })).toBe("AIRPEACE");
    expect(read({ airline: "ENUGU", airlineCode: null })).toBe("ENUGU");
    expect(read({ airline: "UNITED", airlineCode: "P4" })).toBe("AIRPEACE"); // printed code wins
    expect(read({})).toBeUndefined();
    expect([airlineOfCode("N2"), airlineOfCode("qi-556"), airlineOfCode("LOS")]).toEqual(["AERO", "IBOM", undefined]);
  });
});
