import { describe, expect, it, jest } from "@jest/globals";
jest.mock("../../airline-connectors/storage/prismaClient", () => ({ prisma: {} }));
import { cleanPhone, shownName } from "../access";
import { isPushAddress } from "../alerts";
import { readLot, readPhoto } from "../staff";

describe("auction checks", () => {
  it("phone numbers become one form", () => {
    expect(cleanPhone("0803 123 4567")).toBe("+2348031234567");
    expect(cleanPhone("2348031234567")).toBe("+2348031234567");
    expect(cleanPhone("+44 7700 900123")).toBe("+447700900123");
    for (const bad of ["12345", "abc", "", null, "08031234567x"]) expect(cleanPhone(bad)).toBeNull();
  });
  it("other bidders see a first name and initial only", () => expect(shownName({ firstName: "Ade", lastName: "kola" })).toBe("Ade K."));
  it("alerts go only to real push services", () => {
    expect(isPushAddress("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isPushAddress("https://web.push.apple.com/abc")).toBe(true);
    for (const bad of ["http://fcm.googleapis.com/x", "https://localhost/x", "https://169.254.169.254/", "https://fcm.googleapis.com.evil.test/", "https://evil.test/?fcm.googleapis.com", "https://fcm.googleapis.com:8080/x", 5]) expect(isPushAddress(bad)).toBe(false);
  });
  it("a picture is judged by its bytes", () => {
    expect(readPhoto("data:image/png;base64," + Buffer.from("ffd8ffe000104a46494600ff", "hex").toString("base64")).mime).toBe("image/jpeg");
    expect(() => readPhoto("data:image/png;base64," + Buffer.from("<svg onload=alert(1)>").toString("base64"))).toThrow();
    expect(() => readPhoto("data:image/svg+xml;base64,PHN2Zz4=")).toThrow();
  });
  it("a lot needs sensible prices and times", () => {
    const ok = { title: "Suitcases", category: "Travel", start: 1000, step: 100, opensAt: "2027-01-03T10:00:00Z", endsAt: "2027-01-03T12:00:00Z", facts: [["Condition", "New"], ["", "x"]] };
    expect(readLot(ok).facts).toEqual([["Condition", "New"]]);
    for (const bad of [{ start: 0 }, { step: 1.5 }, { endsAt: ok.opensAt }, { category: "Cash" }, { title: "" }, { opensAt: "soon" }]) expect(() => readLot({ ...ok, ...bad })).toThrow();
  });
});
