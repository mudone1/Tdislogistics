import { describe, it, expect } from "@jest/globals";
import { titledLines } from "@/modules/booking-desk/bookingRequest";
import { passengerGap } from "@/modules/booking-desk/passengerCheck";
import { idReplyLine } from "../idReply";

const TODAY = "2026-12-26";

describe("the name read off a passport", () => {
  it("a child or an infant: the date of birth follows the name, day first", () => {
    expect(idReplyLine("BELLO Amina", "2020-03-12", TODAY)).toBe("BELLO Amina 12/03/2020");
    expect(idReplyLine("BELLO Musa", "2026-01-05", TODAY)).toBe("BELLO Musa 05/01/2026");
  });
  it("12 and over: the name alone, from the birthday itself", () => {
    expect(idReplyLine("BELLO Amina", "2014-12-27", TODAY)).toBe("BELLO Amina 27/12/2014");
    expect(idReplyLine("BELLO Amina", "2014-12-26", TODAY)).toBe("BELLO Amina");
    expect(idReplyLine("OKAFOR John", "1985-05-04", TODAY)).toBe("OKAFOR John");
  });
  it("no date, or one that can't be right: the name alone", () => {
    expect(idReplyLine("BELLO Amina", null, TODAY)).toBe("BELLO Amina");
    expect(idReplyLine("BELLO Amina", "2027-03-12", TODAY)).toBe("BELLO Amina");
  });
  it("copied into a booking request, it is read as that child", () => {
    const line = idReplyLine("BELLO Amina", "2020-03-12", TODAY);
    expect(titledLines(`Miss ${line}`)[0]).toMatchObject({ firstName: "Amina", lastName: "BELLO", dateOfBirth: "2020-03-12" });
    expect(passengerGap(`Mr John OKAFOR\n${line}`, [{ firstName: "John", lastName: "Okafor" }, { firstName: "Amina", lastName: "Bello" }])).toBeNull();
  });
});
