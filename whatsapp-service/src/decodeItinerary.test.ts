import { describe, expect, it } from "vitest";
import * as decode from "./decodeItinerary";

const { hasFlightLines, isDecodeCommand } = decode;
/** Back to ordinary letters, with *stars* around the bold headings, so the tests stay readable. */
const plain = (text: string) =>
  text
    .replace(/[\u{1D5D4}-\u{1D607}\u{1D7EC}-\u{1D7F5}](?:[^\n\u{1D608}-\u{1D63B}\u{1D7E2}-\u{1D7EB}]*[\u{1D5D4}-\u{1D607}\u{1D7EC}-\u{1D7F5}])?[:)]?/gu, "*$&*")
    .normalize("NFKC");
const decodeItinerary = (...args: Parameters<typeof decode.decodeItinerary>) => {
  const t = decode.decodeItinerary(...args);
  return t === null ? null : plain(t);
};
const decodeReply = (...args: Parameters<typeof decode.decodeReply>) => plain(decode.decodeReply(...args));
const decodePicture = (...args: Parameters<typeof decode.decodePicture>) => plain(decode.decodePicture(...args));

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

  it("writes the Doha request as a quotation", () => {
    expect(decodeItinerary(SENT, NOW)).toBe(`*ROYAL AIR MAROC – FLIGHT QUOTATION*

*ROUTE:* ABUJA (ABV) – DOHA (DOH)

*PAYMENT OPTIONS*

Option 1 | 1PC | ₦1,095,875
Option 2 | 2PC | ₦1,194,526

*FLIGHT*
*29th December 2026*

*Flight 1: AT586*
- Abuja (ABV) – Casablanca (CMN)
- Departure: 6:50 AM
- Arrival: 10:45 AM
- Class: Economy

*CASABLANCA LAYOVER: 2 HOURS 15 MINUTES*

*Flight 2: AT216*
- Casablanca (CMN) – Doha (DOH)
- Departure: 1:00 PM
- Arrival: 11:10 PM
- Class: Economy`);
  });

  it("uses the partner posts' lettering, and leaves staff's own lines alone", () => {
    const t = decode.decodeItinerary("1. QR 1434 N 12JAN ABVDOH HS1 1405 2215\nCall 08030000000", NOW)!;
    expect(t).toContain("𝗤𝗔𝗧𝗔𝗥 𝗔𝗜𝗥𝗪𝗔𝗬𝗦 – 𝗙𝗟𝗜𝗚𝗛𝗧 𝗗𝗘𝗧𝗔𝗜𝗟𝗦");
    expect(t).toContain("- 𝘋𝘦𝘱𝘢𝘳𝘵𝘶𝘳𝘦: 𝟤:𝟢𝟧 𝘗𝘔");
    expect(t).toContain("\nCall 08030000000");
    expect(t).not.toContain("*");
  });

  const DHAKA = "1 . QR 1434 N 12JAN ABVDOH HS2 1405 2215\n2 . QR 640 N 13JAN DOHDAC HS2 0130 0915\n3 . QR 639 N 13FEB DACDOH HS2 1915 2215\n4 . QR 1431 N 14FEB DOHABV HS2 0840 1430";

  it("writes a family's return trip in the agency's own layout", () => {
    expect(decodeItinerary(`${DHAKA}\nADT 2933688 2PC\nChild (CHD) 2PC ₦2,716,875\ninfant 574,403 1pc`, NOW)).toBe(`*QATAR AIRWAYS – FLIGHT QUOTATION*

*ROUTE:* ABUJA (ABV) – DHAKA (DAC) – ABUJA (ABV)

*PASSENGER & PAYMENT BREAKDOWN*

Adult (ADT) | 2PC | ₦2,933,688
Child (CHD) | 2PC | ₦2,716,875
Infant (INF) | 1PC | ₦574,403
*TOTAL | ₦6,224,966*

*OUTBOUND FLIGHT*
*12th – 13th January 2027*

*Flight 1: QR1434*
- Abuja (ABV) – Doha (DOH)
- Departure: 2:05 PM
- Arrival: 10:15 PM
- Class: Economy

*DOHA LAYOVER: 3 HOURS 15 MINUTES*

*Flight 2: QR640*
- Doha (DOH) – Dhaka (DAC)
- Departure: 1:30 AM (13th January)
- Arrival: 9:15 AM (13th January)
- Class: Economy

*RETURN FLIGHT*
*13th – 14th February 2027*

*Flight 1: QR639*
- Dhaka (DAC) – Doha (DOH)
- Departure: 7:15 PM
- Arrival: 10:15 PM
- Class: Economy

*DOHA LAYOVER: 10 HOURS 25 MINUTES*

*Flight 2: QR1431*
- Doha (DOH) – Abuja (ABV)
- Departure: 8:40 AM (14th February)
- Arrival: 2:30 PM (14th February)
- Class: Economy

*GRAND TOTAL PAYABLE: ₦6,224,966*`);
  });

  describe("the grand total", () => {
    const total = (price: string) => decodeReply(`x decode ${price}`, DHAKA, NOW).match(/GRAND TOTAL PAYABLE: ([^*]+)\*/)?.[1];

    it("is added up only when it is clear how many people each amount covers", () => {
      expect(total("adult 2,933,688 2pc, child 2,716,875 2pc, infant 574,403 1pc")).toBe("₦6,224,966");
      expect(total("ADT 2933688 2PC CHD 2716875 2PC INF 574403 1PC")).toBe("₦6,224,966");
      expect(total("2 adults 2,000,000 each 2pc")).toBe("₦4,000,000");
      expect(total("adult x2 2,000,000 each and infant 100,000.50")).toBe("₦4,100,000.50");
      // Two seats on the flight lines, one amount: for one person or for both?
      expect(total("adult 2,000,000")).toBeUndefined();
      expect(total("2 adults 2,000,000")).toBeUndefined();
      expect(total("payable 2,000,000")).toBeUndefined();
      expect(total("adult 2,000,000, child $900")).toBeUndefined();
      expect(total("adult 1pc 2,000,000, adult 2pc 2,200,000")).toBeUndefined();
    });

    it("is the written one when there is one, with a warning if it doesn't add up", () => {
      expect(total("total 4,000,000")).toBe("₦4,000,000");
      const t = decodeReply("x decode adult 2,000,000, child 1,500,000 total 3,600,000", DHAKA, NOW);
      expect(t).toContain("*GRAND TOTAL PAYABLE: ₦3,600,000*\n\nPlease check the total: the amounts above add up to ₦3,500,000.");
      expect(decodeReply("x decode adult 2,000,000, child 1,500,000 total 3,500,000", DHAKA, NOW)).not.toContain("Please check");
    });
  });

  it("asks again when the price typed with the command can't be read", () => {
    for (const p of ["900k", "adult 9,000,000 blah", "adult 2,000,000, somebody 1,500,000"]) {
      const t = decodeReply(`x decode ${p}`, SENT, NOW);
      expect(t).toContain("couldn't read the price you typed");
      expect(t).not.toContain("1,095,875");
    }
  });

  it("reads Amadeus and Sabre lines", () => {
    const a = decodeItinerary("  1  QR1408 Y 02JAN 6 ABVDOH HK1  1 1455 2340  02JAN  E  QR/ABCDEF", NOW)!;
    expect(a).toContain("*QATAR AIRWAYS – FLIGHT DETAILS*");
    expect(a).toContain("*2nd January 2027*\n\n*Flight 1: QR1408*\n- Abuja (ABV) – Doha (DOH)\n- Departure: 2:55 PM\n- Arrival: 11:40 PM");
    const s = decodeItinerary("1 BA  82Y 05JAN T ABVLHR*SS1  1150P  530A  06JAN W /E", NOW)!;
    expect(s).toContain("*5th – 6th January 2027*");
    expect(s).toContain("- Departure: 11:50 PM\n- Arrival: 5:30 AM (6th January)");
  });

  it("gives the arrival day for every way it is marked, or not marked", () => {
    for (const arrive of ["0610", "#0610", "0610+1", "0610  30DEC"]) expect(decodeItinerary(`1. TK 624 Y 29DEC LOSIST HK1 2310 ${arrive}`, NOW)).toContain("6:10 AM (30th December)");
    expect(decodeItinerary("1. TK 624 Y 29DEC LOSIST HK1 0800 0900+2", NOW)).toContain("(31st December)");
    expect(decodeItinerary("1. TK 624 Y 31DEC LOSIST HK1 2310 0610", NOW)).toContain("*31st December 2026 – 1st January 2027*");
    expect(decodeItinerary("1. TK 624 Y 31JAN LOSIST HK1 2310 0610", NOW)).toContain("*31st January – 1st February 2027*");
  });

  it("counts a wait past midnight, and splits going from return", () => {
    const t = decodeItinerary(
      "1. ET 950 Y 02JAN ABVADD HK2 1300 2130\n2. ET 700 Y 03JAN ADDLHR HK2 0115 0650\n3. ET 701 Y 20JAN LHRADD HK2 2050 #0645\n4. ET 951 Y 21JAN ADDABV HK2 0900 1145",
      NOW
    )!;
    expect(t).toContain("*OUTBOUND FLIGHT*\n*2nd – 3rd January 2027*");
    expect(t).toContain("*RETURN FLIGHT*\n*20th – 21st January 2027*");
    expect(t).toContain("*ADDIS ABABA LAYOVER: 3 HOURS 45 MINUTES*");
    expect(t).toContain("*ADDIS ABABA LAYOVER: 2 HOURS 15 MINUTES*");
    expect(t).toContain("*PASSENGERS:* 2");
  });

  it("names each trip and airline when there are several", () => {
    const t = decodeItinerary("1. AT 586 S 29DEC ABVCMN HS1 0650 1045\n2. BA 82 J 05JAN LOSLHR HS1 1000 1630\n3. BA 83 J 09JAN LHRACC HS1 1000 1630", NOW)!;
    expect(t).toContain("*ROYAL AIR MAROC & BRITISH AIRWAYS – FLIGHT DETAILS*");
    expect(t).toContain("*ROUTE:* ABUJA (ABV) – CASABLANCA (CMN) / LAGOS (LOS) – LONDON HEATHROW (LHR) – ACCRA (ACC)");
    expect(t).toContain("*TRIP 2: LAGOS – LONDON HEATHROW*\n*5th January 2027*\n\n*Flight 1: BA82 (British Airways)*");
    expect(t).toContain("- Class: Business");
  });

  it("never guesses a cabin, a city or an airline, and keeps lines it can't read", () => {
    const t = decodeItinerary("1. TK 624 K 29DEC LOSXQX HL1 0800 0900\nNon refundable, issue before 6pm\nfare 850 USD\n2 . AT 216 S 29DEC", NOW)!;
    expect(t).not.toContain("Class:");
    expect(t).toContain("- Lagos (LOS) – XQX\n");
    expect(t).toContain("- Status: on the waiting list");
    expect(t).toContain("Non refundable, issue before 6pm\nfare 850 USD\n2 . AT 216 S 29DEC");
  });

  it("reads the usual ways a price is typed", () => {
    const price = (line: string) => decodeItinerary(`1. AT 586 S 29DEC ABVCMN HS1 0650 1045\n${line}`, NOW)!.split("*PAYMENT BREAKDOWN*\n\n")[1]?.split("\n\n")[0];
    expect(price("Total: ₦1,095,875")).toBe("Amount: ₦1,095,875");
    expect(price("NGN 1095875 - 2pcs 23kg")).toBe("Baggage: 2PC (23kg)\nAmount: ₦1,095,875");
    expect(price("price $1,250 30kg")).toBe("Baggage: 30kg\nAmount: $1,250");
    expect(price("call 08031234567")).toBeUndefined();
  });

  it("shows the price typed with the command instead of the one in the message", () => {
    const t = decodeReply("x decode payable 1,200,000 1pc", SENT, NOW);
    expect(t).toContain("Baggage: 1PC\nAmount: ₦1,200,000");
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
      expect(decodePicture(read, "x decode payable 1,300,000", "payable 1,200,000", NOW)).toContain("Amount: ₦1,300,000");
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
    expect(decodeReply("x decode", SENT, NOW)).toContain("ABUJA (ABV) – DOHA (DOH)");
    expect(decodeReply(`x decode\n${SENT}`, "", NOW)).toContain("ABUJA (ABV) – DOHA (DOH)");
    expect(decodeReply("x decode", "Good morning", NOW)).toContain("I couldn't find flight lines there");
  });
});
