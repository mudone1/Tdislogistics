import { describe, expect, it } from "@jest/globals";
import { rebookAnswer, type RebookJob } from "../rebook";

const now = new Date("2026-12-26T09:00:00Z"); // 10:00 AM Lagos
const job = (over: Partial<RebookJob> = {}): RebookJob => ({
  airline: "ARIK", pnr: "1CCHPL", origin: "ABV", destination: "LOS", departureDate: "2026-12-26", returnDate: null, preferredDepartureTime: "12:45", preferredReturnTime: null,
  cabinClass: "ECONOMY", returnCabinClass: null, title: "Mr", firstName: "Abdul", lastName: "Omoto", phone: "0803", email: "a@b.com",
  additionalPassengers: [{ type: "CHILD", title: "Mstr", firstName: "David", lastName: "Omoto", dateOfBirth: "2020-03-12" }, { type: "ADULT", title: "Mrs", firstName: "Ada", lastName: "Omoto" }],
  legs: null, ticketStatus: "BOOKED", holdExpiresAt: "2026-12-26T08:45:00.000Z", totalPayable: "149859", ...over,
});
const ready = (over: Partial<RebookJob> = {}) => {
  const a = rebookAnswer(job(over), now);
  if (a.status !== "ready") throw new Error(JSON.stringify(a));
  return a;
};

describe("rebook: the saved booking (TDIS, 2026-12-26)", () => {
  it("brings back everyone, the flight and the contacts", () => {
    const a = ready();
    expect(a).toMatchObject({ samePnr: true, oldTotal: 149859, usf: false });
    expect(a.request).toMatchObject({ airline: "ARIK", origin: "ABV", destination: "LOS", date: "2026-12-26", time: "12:45", phone: "0803", email: "a@b.com" });
    expect(a.request.passengers).toEqual([
      { title: "Mr", firstName: "Abdul", lastName: "Omoto" },
      { title: "Master", firstName: "David", lastName: "Omoto", type: "CHILD", dateOfBirth: "2020-03-12" },
      { title: "Mrs", firstName: "Ada", lastName: "Omoto" },
    ]);
  });
  it("same PNR on the four and ValueJet, a new one on the others", () => {
    for (const airline of ["AIRPEACE", "AERO", "IBOM", "ARIK", "VALUEJET"]) expect(ready({ airline }).samePnr).toBe(true);
    for (const airline of ["UNITED", "ENUGU", "RANO", "XEJET"]) expect(ready({ airline }).samePnr).toBe(false);
    expect(ready({ airline: "UNITED_USF" })).toMatchObject({ usf: true, samePnr: false, request: { airline: "UNITED" } });
  });
  it("a return is a new booking on the four, the same PNR on ValueJet", () => {
    expect(ready({ returnDate: "2026-12-30" }).samePnr).toBe(false);
    expect(ready({ airline: "VALUEJET", returnDate: "2026-12-30" }).samePnr).toBe(true);
  });
  it("a ticket still valid isn't rebooked; ValueJet's own site is asked", () => {
    const holdExpiresAt = "2026-12-26T09:25:00.000Z";
    expect(rebookAnswer(job({ holdExpiresAt }), now)).toEqual({ status: "valid", until: holdExpiresAt });
    expect(rebookAnswer(job({ airline: "UNITED", holdExpiresAt: "26Dec26 10:25" }), now)).toEqual({ status: "valid", until: "26Dec26 10:25" });
    expect(ready({ airline: "VALUEJET", holdExpiresAt }).samePnr).toBe(true);
  });
  it("not when issued, gone, or on Overland", () => {
    expect(rebookAnswer(job({ ticketStatus: "ISSUED" }), now)).toEqual({ status: "no", reason: "issued" });
    expect(rebookAnswer(job({ preferredDepartureTime: "09:45" }), now)).toEqual({ status: "no", reason: "departed" });
    expect(rebookAnswer(job({ airline: "OVERLAND" }), now)).toEqual({ status: "no", reason: "airline" });
  });
  it("keeps Future Fare's class and Enugu Air's journeys", () => {
    expect(ready({ legs: [{ origin: "ABV", destination: "LOS", date: "2026-12-26", time: null, fareClass: "Y" }] }).request.futureFare).toBe(true);
    expect(ready({ legs: [{ rebookOf: "X", origin: "ABV", destination: "LOS", date: "2026-12-26", time: null }] }).request.futureFare).toBeUndefined();
    const legs = [{ origin: "QRW", destination: "LOS", date: "2026-12-26", time: "12:35" }, { origin: "LOS", destination: "ABV", date: "2027-01-02", time: "10:50" }];
    expect(ready({ airline: "ENUGU", legs }).request.legs).toEqual(legs);
  });
});
