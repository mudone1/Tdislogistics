import { describe, expect, it } from "vitest";
import { decodeItinerary, decodePicture, decodeReply, hasFlightLines, isDecodeCommand } from "./decodeItinerary";

const NOW = Date.parse("2026-12-28T07:22:00Z");
const SENT = `1 . AT  586 S  29DEC ABVCMN HS1  0650   1045  O         E TU
 2 . AT  216 S  29DEC CMNDOH HS1  1300   2310  O         E TU


*payable 1,095,875..........1pc*

*payable 1,194,526.........2pc*`;

describe("x decode", () => {
  it("knows the command, and leaves X and ordinary chat alone", () => {
    for (const t of ["x decode", "X Decode", "xdecode", "@tdisbot x decode", "x decode."]) expect(isDecodeCommand(t)).toBe(true);
    for (const t of ["x", "X please", "decode", "x decoder", "fax decode"]) expect(isDecodeCommand(t)).toBe(false);
  });

  it("writes the Doha request the way a passenger reads it", () => {
    expect(decodeItinerary(SENT, NOW)).toBe(`*YOUR FLIGHT DETAILS*

*Abuja to Doha*
1 stop: Casablanca

1. *Abuja to Casablanca*
Royal Air Maroc, flight AT 586
Date: Tuesday 29 December 2026
Departs Abuja: 6:50 AM
Arrives Casablanca: 10:45 AM
Economy Class

Waiting time in Casablanca: 2 hours 15 minutes

2. *Casablanca to Doha*
Royal Air Maroc, flight AT 216
Date: Tuesday 29 December 2026
Departs Casablanca: 1:00 PM
Arrives Doha: 11:10 PM
Economy Class

*PRICE OPTIONS*
1. ₦1,095,875 with 1 checked bag
2. ₦1,194,526 with 2 checked bags

All times are local time in each city.`);
  });

  it("reads Amadeus and Sabre lines", () => {
    const a = decodeItinerary("  1  QR1408 Y 02JAN 6 ABVDOH HK1  1 1455 2340  02JAN  E  QR/ABCDEF", NOW)!;
    expect(a).toContain("Qatar Airways, flight QR 1408\nDate: Saturday 2 January 2027\nDeparts Abuja: 2:55 PM\nArrives Doha: 11:40 PM");
    const s = decodeItinerary("1 BA  82Y 05JAN T ABVLHR*SS1  1150P  530A  06JAN W /E", NOW)!;
    expect(s).toContain("Departs Abuja: 11:50 PM\nArrives London Heathrow: 5:30 AM on Wednesday 6 January 2027");
  });

  it("gives the arrival day for every way it is marked, or not marked", () => {
    for (const arrive of ["0610", "#0610", "0610+1", "0610  30DEC"]) expect(decodeItinerary(`1. TK 624 Y 29DEC LOSIST HK1 2310 ${arrive}`, NOW)).toContain("6:10 AM on Wednesday 30 December 2026");
    expect(decodeItinerary("1. TK 624 Y 29DEC LOSIST HK1 0800 0900+2", NOW)).toContain("on Thursday 31 December 2026");
  });

  it("counts a wait past midnight, and splits going from return", () => {
    const t = decodeItinerary(
      "1. ET 950 Y 02JAN ABVADD HK2 1300 2130\n2. ET 700 Y 03JAN ADDLHR HK2 0115 0650\n3. ET 701 Y 20JAN LHRADD HK2 2050 #0645\n4. ET 951 Y 21JAN ADDABV HK2 0900 1145",
      NOW
    )!;
    expect(t).toContain("*GOING: Abuja to London Heathrow*\n1 stop: Addis Ababa");
    expect(t).toContain("*RETURN: London Heathrow to Abuja*");
    expect(t).toContain("Waiting time in Addis Ababa: 3 hours 45 minutes");
    expect(t).toContain("Waiting time in Addis Ababa: 2 hours 15 minutes");
    expect(t).toContain("Passengers: 2");
  });

  it("never guesses a cabin, a city or an airline, and keeps lines it can't read", () => {
    const t = decodeItinerary("1. TK 624 K 29DEC LOSXQX HL1 0800 0900\nNon refundable, issue before 6pm\nfare 850 USD\n2 . AT 216 S 29DEC", NOW)!;
    expect(t).not.toContain("Class");
    expect(t).toContain("*Lagos to XQX*");
    expect(t).toContain("Status: on the waiting list");
    expect(t).toContain("Non refundable, issue before 6pm\nfare 850 USD\n2 . AT 216 S 29DEC");
  });

  it("reads the usual ways a price is typed", () => {
    const price = (line: string) => decodeItinerary(`1. AT 586 S 29DEC ABVCMN HS1 0650 1045\n${line}`, NOW)!.split("*PRICE*\n")[1]?.split("\n")[0];
    expect(price("Total: ₦1,095,875")).toBe("₦1,095,875");
    expect(price("NGN 1095875 - 2pcs 23kg")).toBe("₦1,095,875 with 2 checked bags (23kg)");
    expect(price("price $1,250 30kg")).toBe("$1,250 with 30kg checked baggage");
    expect(price("call 08031234567")).toBeUndefined();
    expect(price("payable 1,095,875 adult, 900,000 child")).toBeUndefined();
  });

  it("shows the price typed with the command instead of the one in the message", () => {
    const t = decodeReply("x decode payable 1,200,000 1pc", SENT, NOW);
    expect(t).toContain("*PRICE*\n₦1,200,000 with 1 checked bag");
    expect(t).not.toContain("1,095,875");
    expect(decodeReply("x decode please", SENT, NOW)).not.toContain("please");
  });

  describe("on a picture", () => {
    const flights = ["1 . AT 586 S 29DEC ABVCMN HS1 0650 1045 O E TU", "2 . AT 216 S 29DEC CMNDOH HS1 1300 2310 O E TU"];
    const read = { flightRows: 2, flights, prices: ["payable 1,095,875 1pc"] };

    it("decodes it exactly as typed lines, and asks for a check", () => {
      const typed = decodeItinerary([...flights, ...read.prices].join("\n"), NOW);
      expect(decodePicture(read, "x decode", "", NOW)).toBe(`${typed}\n\nRead from a picture. Please check the dates, times and price.`);
    });

    it("takes the price from the command, then the caption, then the picture", () => {
      expect(decodePicture(read, "x decode payable 1,300,000", "payable 1,200,000", NOW)).toContain("*PRICE*\n₦1,300,000");
      const caption = decodePicture(read, "x decode", "payable 1,200,000", NOW);
      expect(caption).toContain("₦1,200,000");
      expect(caption).not.toContain("1,095,875");
    });

    it("sends no flights when one of them wasn't read", () => {
      const bad = [
        { ...read, flightRows: 3 },
        { ...read, flights: [flights[0], "2 . AT 2?6 S 29DEC CMNDOH HS1 1300 2310"] },
        { ...read, flights: [] },
      ];
      for (const r of bad) {
        const t = decodePicture(r, "x decode", "", NOW);
        expect(t).toContain("couldn't read every flight");
        expect(t).not.toContain("Casablanca");
      }
      expect(decodePicture({ flightRows: 0, flights: [], prices: [] }, "x decode", "", NOW)).toContain("couldn't find flight lines in that picture");
    });

    it("isn't read when the flight lines are typed anyway", () => {
      expect(hasFlightLines("x decode", SENT)).toBe(true);
      expect(hasFlightLines(`x decode\n${SENT}`, "")).toBe(true);
      expect(hasFlightLines("x decode", "payable 1,200,000")).toBe(false);
    });
  });

  it("uses the tagged message, or lines typed after the command, or says what to do", () => {
    expect(decodeReply("x decode", SENT, NOW)).toContain("Abuja to Doha");
    expect(decodeReply(`x decode\n${SENT}`, "", NOW)).toContain("Abuja to Doha");
    expect(decodeReply("x decode", "Good morning", NOW)).toContain("I couldn't find flight lines there");
  });
});
