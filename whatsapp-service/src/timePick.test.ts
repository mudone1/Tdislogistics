import { describe, it, expect } from "vitest";
import { isOnlyTime, pickListed } from "./timePick";

describe("picking a listed flight", () => {
  const list = ["07:30", "11:10", "16:25"];
  it.each(["1", "1.", "option 1", "take 1", "7:30", "7.30", "730", "0730", "07:30", "7 30", "7:30am", "7:30 AM", "7.30a.m", "730am", "7 30 am", "0730hrs", "7am", "7 a.m.", "7 AM", "7", "7 o'clock", "07:30 AM", "7:30am pls", "the 7:30 one", "by 7", "1. 07:30 AM – ₦95,000", "7 in the morning", "@2348012345678 7:30"])(
    "%s is the 7:30 flight",
    (said) => expect(pickListed(said, list)).toEqual({ index: 0 })
  );
  it.each([["4:25", 2], ["4pm", 2], ["4", 2], ["16:25", 2], ["1625", 2], ["at 4", 2], ["11", 1], ["2", 1], ["3", 2]])("%s", (said, index) =>
    expect(pickListed(said as string, list)).toEqual({ index })
  );
  it.each(["ok", "", "call me by 7", "9am", "8", "7pm", "150", "400", "1990", "7:30 and 11:10", "22 Dec", "08031234567", "7:75", "option 9", "Mr John"])("%s picks nothing", (said) =>
    expect(pickListed(said, list)).toBeNull()
  );
  it("the exact time before another in the same hour; asks when two fit", () => {
    expect(pickListed("7am", ["07:00", "07:45"])).toEqual({ index: 0 });
    expect(pickListed("7:45", ["07:00", "07:45"])).toEqual({ index: 1 });
    expect(pickListed("7am", ["07:10", "07:45"])).toEqual({ unsure: [0, 1] });
    expect(pickListed("7", ["07:30", "19:00"])).toEqual({ unsure: [0, 1] });
    expect(pickListed("7pm", ["07:30", "19:00"])).toEqual({ index: 1 });
  });
  it("a number in the list is that number; asked when it may be another flight's hour", () => {
    const long = ["06:30", "07:30", "09:00", "10:00", "12:00", "14:00", "16:00"];
    expect(pickListed("2", long)).toEqual({ index: 1 });
    expect(pickListed("take 2", long)).toEqual({ index: 1 });
    expect(pickListed("7", long)).toEqual({ unsure: [6, 1] });
    expect(pickListed("7am", long)).toEqual({ index: 1 });
    expect(pickListed("option 7", long)).toEqual({ index: 6 });
  });
});

it("a reply that is only a time", () => {
  for (const t of ["7 30", "0730", "7 a.m.", "7:30", "730am"]) expect(isOnlyTime(t)).toBe(true);
  for (const t of ["7", "150", "2026", "ok", "08031234567"]) expect(isOnlyTime(t)).toBe(false);
});
