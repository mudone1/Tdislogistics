import { describe, expect, it } from "@jest/globals";
import {
  availabilityCommand,
  cheapestClass,
  emailCommand,
  childNameCommand,
  infantNameCommand,
  infantSsrCommand,
  purgeCommand,
  nameCommand,
  parseAvailability,
  phoneCommand,
  pickOption,
  readBookingTotal,
  readPnr,
  receivedFromCommand,
  sellCommand,
  sellConfirmed,
  timeLimitCommand,
  bookingSegments,
  issuedTicketNumbers,
  retrieveCommand,
} from "../kiuTerminal";

// Text as the terminal printed it in the staff recording (2026-12-12).
const AVAILABILITY = `
** KIU AVAILABILITY ** TO LOS/LAGOS, NG   WED 23DEC26
  1  VK   203  J2 CC W9 D5 S9 B9 H9 K7    ABV   LOS    06:30   07:45   S   0 CR9 X67  01:15
               L5 MC NC OC QC TC
  2  VK   205  J3 C1 W9 D8 S9 B9 H9 K9    ABV   LOS    09:15   10:30   S   0 CR9 X67  01:15
               L9 M9 N9 O9 Q9 T9
  8  VK   324  J3 C1 W9 D8 S9 B9          ABV   PHC    10:55   12:05   S   0 CR9 1235 01:10
     VK   227  W9 D4 S9 B9 H9 K9 L9       PHC   LOS    17:05   18:15   S   0 738 D    01:10 >7:20
               M9 N9 O9 Q9 T9
  9  VK   354  W7 DC S9 BC                ABV   JOS    11:15   12:00   S   0 CR9 135  00:45
     VK   253  W9 DC S9 BC                JOS   LOS    12:40   14:00   S   0 CR9 135  01:20 >2:45
  1* MORE CARRIER DISPLAY
`;

const ER = `RP/ABVCB730 - TDIS LOGISTICS LIMITED
  1.1ABDULWAHAB/MUHAMMED
  2.1ALIYU/IBRAHIM
  1  VK203 L 23DEC WE ABVLOS HK2   0630 0745
TKT/TIME LIMIT
  1 TX ABV 2300/12DEC-SAT
CONTACTS
  1-ABV 08140962303
RECEIVED FROM - MUHAMMED
ABV.ABV1000-08 1655/12DEC26   *MIIBMR
`;

const WS = `FARE NOT GUARANTEED UNTIL TICKETED

    PASSENGER          TYPE      FARE (IN NGN)       TAX       FEE      PER PSGR
 1. ALIYU/IBRAHIM       ADT             240000    142000         0        382000
              TOTALS    2             240000    142000         0        382000

BAGGAGE ALLOWANCE`;

describe("KIU terminal commands", () => {
  it("builds the commands staff type", () => {
    expect(availabilityCommand("2026-12-23", "abv", "los")).toBe("123DECABVLOS");
    expect(sellCommand(2, "L", 1)).toBe("02L1");
    expect(nameCommand("Abdulwahab", "Muhammed")).toBe("-ABDULWAHAB/MUHAMMED");
    expect(nameCommand("Van Der-Berg", "Anna Marie")).toBe("-VAN DER BERG/ANNA MARIE");
    expect(nameCommand("Okafor Nwosu", "Chinedu Emeka")).toBe("-OKAFOR NWOSU/CHINEDU EMEKA");
    expect(phoneCommand("+234 814 096 2303")).toBe("AP08140962303");
    expect(phoneCommand("8140962303")).toBe("AP08140962303");
    expect(emailCommand("muhammed@gmail.com")).toBe("APE-MUHAMMED@GMAIL.COM");
    expect(receivedFromCommand("Muhammed Abdulwahab")).toBe("RFMUHAMMED");
  });

  it("children and infants, as TDIS types them", () => {
    expect(childNameCommand("Onumaegbu", "Esther", "Miss")).toBe("-ONUMAEGBU/ESTHER MISS CHD");
    expect(childNameCommand("Bello", "Musa", "Mstr")).toBe("-BELLO/MUSA MSTR CHD");
    // The desk sends an infant boy's title as "Mr".
    expect(infantNameCommand("Onumaegbu", "Kingdavid", "Mr", 1)).toBe("-I/ONUMAEGBU/KINGDAVID MSTR*P1");
    expect(infantSsrCommand("Onumaegbu", "Kingdavid", "2026-04-26", 1)).toBe("4INFT/ONUMAEGBU/KINGDAVID26APR26/P1");
    expect(infantSsrCommand("Bello", "Amina", "2025-01-05", 2)).toBe("4INFT/BELLO/AMINA05JAN25/P2");
    expect(infantNameCommand("Bello", "Amina", "Miss", 2)).toBe("-I/BELLO/AMINA MISS*P2");
  });

  it("time limit: 23:00 for later days, an hour from now for today", () => {
    const sixPmLagos = new Date("2026-12-12T17:00:00Z");
    expect(timeLimitCommand("2026-12-23", sixPmLagos)).toBe("8X2300");
    expect(timeLimitCommand("2026-12-12", sixPmLagos)).toBe("8X1900");
    const elevenThirtyPm = new Date("2026-12-12T22:30:00Z");
    expect(timeLimitCommand("2026-12-13", elevenThirtyPm)).toBe("8X2359");
    expect(timeLimitCommand("2026-12-13", new Date("2026-12-12T21:30:00Z"))).toBe("8X2330");
  });
});

describe("reading the terminal", () => {
  it("reads the flight list, with connections marked", () => {
    const options = parseAvailability(AVAILABILITY);
    expect(options.map((o) => o.line)).toEqual([1, 2, 8, 9]);
    expect(options[0]).toMatchObject({ flight: "VK203", from: "ABV", to: "LOS", departure: "06:30", segments: 1 });
    expect(options[0].classes).toContain("L5");
    expect(options[0].classes).toContain("TC");
    expect(options[2]).toMatchObject({ segments: 2, to: "LOS", arrival: "18:15" });
  });

  it("picks the direct flight at the asked time", () => {
    const options = parseAvailability(AVAILABILITY);
    expect(pickOption(options, "ABV", "LOS", "06:30")?.line).toBe(1);
    expect(pickOption(options, "ABV", "LOS", "09:00")?.line).toBe(2); // same hour
    expect(pickOption(options, "ABV", "LOS", "17:05")).toBeNull(); // only a connection then
  });

  it("takes the cheapest open class with enough seats", () => {
    const classes = parseAvailability(AVAILABILITY)[0].classes;
    expect(cheapestClass(classes, 2)).toBe("L"); // what staff chose in the video
    expect(cheapestClass(classes, 6)).toBe("K"); // L has only 5
    expect(cheapestClass(classes, 1, "PREMIUM")).toBe("D");
    expect(cheapestClass("MC NC OC", 1)).toBeNull();
  });

  it("confirms the sell", () => {
    expect(sellConfirmed("  1   VK203 L 23DEC WE ABVLOS SS2  0630 0745", 2)).toBe(true);
    expect(sellConfirmed("UNABLE - CLASS CLOSED", 2)).toBe(false);
  });

  it("reads the PNR and the booking's total", () => {
    expect(readPnr(ER)).toBe("MIIBMR");
    expect(readPnr("ITINERARY * MIIBMR")).toBe("MIIBMR");
    expect(readPnr("NEED RECEIVED FROM")).toBeNull();
    expect(readBookingTotal(WS)).toBe(382000);
    expect(readBookingTotal("NO FARE")).toBeNull();
    // Figures from the hold of 26 Dec (names changed): the caption said 501,998.
    const family = `     PASSENGER          TYPE      FARE (IN NGN)       TAX       FEE      PER PSGR
  1. TESTER/ADAEZE MAY.. ADT             354284    147714         0        501998
  2. TESTER/OBI MSTR     CHD             265714    143286         0        409000
               TOTALS    4             619998    291000         0        910998

BAGGAGE ALLOWANCE`;
    expect(readBookingTotal(family)).toBe(910998);
    expect(readBookingTotal(family.replace(/\n/g, "\r\n"))).toBe(910998);
    expect(readBookingTotal(family.replace(/^.*TOTALS.*$/m, ""))).toBe(910998); // no TOTALS line: added up
  });
});

describe("opening a ticket", () => {
  const before = `RP/ABVCB730 - TDIS LOGISTICS LIMITED
  1.1JACKRICH/TEIN
  1  VK321 D 13DEC SU PHCABV HK1   1005 1115
TKT/TIME LIMIT
  1 TKT/OK * 10DEC26/ABV1000-01
  2 TKT/ET 6880300225988 * 10DEC26/ABV1000-01 - JACKRICH/T.
FARE - PRICE RETAINED
RECEIVED FROM - AGENT01 SALES
ABV.ABV1000-01 1635/10DEC26   *SJZYUR -H`;
  const after = `RP/ABVCB730 - TDIS LOGISTICS LIMITED
  1.1JACKRICH/TEIN
NO ITIN
TKT/TIME LIMIT
  2 TKT/ET 6880300225988 * 10DEC26/ABV1000-01 - JACKRICH/T.
ABV.ABV1000-01 1635/10DEC26   *SJZYUR -H`;
  it("reads flights and e-tickets from the booking display (screenshot of 10 Dec)", () => {
    expect(retrieveCommand("sjzyur")).toBe("*SJZYUR");
    expect(bookingSegments(before)).toEqual(["1  VK321 D 13DEC SU PHCABV HK1   1005 1115"]);
    expect(issuedTicketNumbers(before)).toEqual(["6880300225988"]);
    expect(bookingSegments(after)).toEqual([]);
    expect(issuedTicketNumbers(after)).toEqual(["6880300225988"]);
    expect(issuedTicketNumbers("  1 TX ABV 2300/12DEC-SAT")).toEqual([]); // a hold: never opened
  });
});

describe("purge date (TDIS, 2026-12-22)", () => {
  it("is exactly a year after the booking day in Lagos", () => {
    expect(purgeCommand(new Date("2026-12-22T05:00:00Z"))).toBe("40THS/PURGE/22DEC27");
    expect(purgeCommand(new Date("2026-12-31T23:30:00Z"))).toBe("40THS/PURGE/01JAN28"); // already 1 Jan in Lagos
    expect(purgeCommand(new Date("2028-02-29T10:00:00Z"))).toBe("40THS/PURGE/28FEB29");
  });
});
