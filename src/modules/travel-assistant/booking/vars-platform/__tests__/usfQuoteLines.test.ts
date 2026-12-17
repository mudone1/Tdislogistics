import { describe, it, expect } from "@jest/globals";
import { quoteLines } from "../VarsQuote";

describe("Q USF lines (TDIS, 2026-12-17)", () => {
  const quote = {
    origin: "ABV", destination: "LOS", date: "2026-12-20",
    flights: [
      { time: "07:20", arrival: null, flightNumber: "UN0720", fares: [{ name: "Economy Promo", amount: null, soldOut: true, seats: 0 }] },
      { time: "13:00", arrival: null, flightNumber: "UN0130", fares: [{ name: "Economy Promo", amount: 98000, soldOut: false, seats: 3 }, { name: "Economy Saver", amount: 110000, soldOut: false, seats: 9 }] },
      { time: "17:45", arrival: null, flightNumber: null, fares: [{ name: "Economy Promo", amount: 99000, soldOut: false, seats: 2 }] },
    ],
  };
  it("time, USF price and the normal portal price; no flight number", () => {
    const normal = [
      { departureTime: "13:00", fareClasses: [{ fare: 120000, soldOut: false }, { fare: 90000, soldOut: true }] },
      { departureTime: "17:45", fareClasses: [{ fare: 130000, soldOut: true }] },
    ];
    expect(quoteLines(quote, normal)).toEqual([
      "07:20 at sold out",
      "13:00 USF ₦98,000 · normal portal ₦120,000",
      "17:45 USF ₦99,000 · normal portal sold out",
    ]);
  });
  it("normal search failed", () => {
    expect(quoteLines(quote, null)[1]).toBe("13:00 USF ₦98,000 · normal portal not checked");
  });
});
