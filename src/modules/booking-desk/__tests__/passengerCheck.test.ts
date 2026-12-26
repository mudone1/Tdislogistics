import { describe, expect, it } from "@jest/globals";
import { passengerGap, saidCount, splitStuckTitles } from "../passengerCheck";

const p = (firstName: string, lastName: string) => ({ firstName, lastName });
const three = [p("Daniel Favour", "Ojone"), p("Faith", "Omosogie"), p("Esther", "Edeki Osarenoma")];

// A request for five was held for three (TDIS, 2026-12-25).
describe("passengers left out of the reading", () => {
  it("titled names the reader missed are asked about", () => {
    const gap = passengerGap("Benin to Abuja 3rd January 12pm United\nMrs Daniel Favour Ojone\nMiss Faith Omosogie\nMrs Edeki Osarenoma Esther\nMr Peter Obiora\nMaster Samuel Obiora", three);
    expect(gap).toContain("I read 3");
    expect(gap).toContain("Peter Obiora, Samuel Obiora");
    expect(gap).not.toMatch(/^(?:route \(|passenger name)/); // the bot takes those for "not a request"
  });

  it("plain and numbered lists too", () => {
    expect(passengerGap("BNI-ABV 3 Jan\n1. Daniel Favour Ojone\n2. Faith Omosogie\n3. Edeki Osarenoma Esther\n4. Peter Obiora\n5. Samuel Obiora", three)).toContain("Peter Obiora, Samuel Obiora");
    expect(passengerGap("John Okafor, Mary Obi, Peter Eze\nABV-LOS 3 Jan", [p("John", "Okafor"), p("Mary", "Obi")])).toContain("Peter Eze");
  });

  it("two people joined into one", () => {
    expect(passengerGap("Daniel Favour\nOjone Blessing\nABV LOS 3 Jan", [p("Daniel Favour", "Ojone Blessing")])).toContain("Ojone Blessing");
  });

  it("a family with one surname: the missed one is still found", () => {
    expect(passengerGap("Mr John Okafor\nMrs Mary Okafor\nMiss Ada Okafor", [p("John", "Okafor"), p("Ada", "Okafor")])).toContain("Mary Okafor");
  });

  it("the message says how many", () => {
    expect(passengerGap("5pax BNI ABV 3 Jan", three)).toContain("the message says 5");
    expect(passengerGap("2 adults 2 children", three)).toContain("the message says 4");
    expect(saidCount("5 pax\n3 pax")).toBe(3);
    expect(saidCount("08031234567 12:30 3 Jan")).toBeNull();
  });

  it("a count sent afterwards settles it", () => {
    expect(passengerGap("Mrs Daniel Favour Ojone\nMiss Faith Omosogie\nMrs Esther Edeki Osarenoma\nMr Peter Obiora\n3 pax", three)).toBeNull();
  });
});

describe("nothing is asked when everyone was read", () => {
  it.each([
    ["B United Abuja to Lagos 25th Dec 7am\nMr John Okafor\n08031234567\njohn@example.com", [p("John", "Okafor")]],
    ["B Air Peace\nMiss Angel Osumade abv los 4:40pm today", [p("Angel", "Osumade")]],
    ["Good morning sir\nKindly book for\nOKAFOR, John\nMary Obi\nEnugu Air\nThank you", [p("John", "OKAFOR"), p("Mary", "Obi")]],
    ["Mr John Okafor and Mrs Mary Okafor\nPort Harcourt to Abuja\nEconomy class", [p("John", "Okafor"), p("Mary", "Okafor")]],
    ["Mr John Okafor\nMrs Amina Bello\nMiss Amina Bello 12/03/2025", [p("John", "Okafor"), p("Amina", "Bello"), p("Amina", "Bello")]],
    ["John Okafor\nLos abv 3 Jan\nMr John Okafor", [p("John", "Okafor")]],
    ["Faith Omosogie\nABV LOS\nMiss Faith Ada Omosogie", [p("Faith Ada", "Omosogie")]],
    ["Business class: Elijah Friday\nEconomy\nAKINBO Oluwatosin Osamudiame\nIreoluwa Abimbola Giwa-Osagie\nAbv los 12pm 20th Dec", [p("Elijah", "Friday"), p("Oluwatosin Osamudiame", "AKINBO"), p("Ireoluwa Abimbola", "Giwa-Osagie")]],
    ["Mr Shokare Daisy\nWarri - Lagos Dec 26th 12:35pm\nLagos - Abuja Jan 2nd 10:50am\nEnugu Air", [p("Shokare", "Daisy")]],
    ["Mr Nicholas Achikasim\nAbuja to Benin 2pm 13/12/26.\n2 adults", [p("Nicholas", "Achikassim"), p("Ada", "Obi")]],
    ["Lead: Dr Samson Oyebode Oyetunde\nAdult male\nDOB 12/03/1985", [p("Dr Samson Oyebode", "Oyetunde")]],
  ])("%s", (text, passengers) => {
    expect(passengerGap(text, passengers)).toBeNull();
  });

  it("no passengers read: the names are asked for already", () => {
    expect(passengerGap("5 pax", [])).toBeNull();
  });
});

describe("a date on its own line is not a passenger (TDIS, 2026-12-26)", () => {
  const mary = [{ firstName: "Mary", lastName: "ULO" }];
  it("the request that was asked about twice", () => {
    expect(passengerGap("Abuja Lagos\n6:30pm\n Mrs Mary ULO\n27th Dec\n08039182596\nmary@example.com\nAirpeace", mary)).toBeNull();
  });
  it.each(["27th Dec", "27th December", "27 Dec", "27 Dec Sunday", "Sunday 27th Dec", "1st of January", "2nd Jan, Saturday", "27TH DEC 2026", "3rd May", "27th Dec evening", "30kg extra luggage", "Sun Dec 27"])("%s", (line) => {
    expect(passengerGap(`Mrs Mary ULO\n${line}\nAirpeace`, mary)).toBeNull();
    expect(passengerGap(`${line}\nMrs Mary ULO`, mary)).toBeNull();
  });
  it.each(["Sunday Okafor", "2. May Johnson", "3 June Adeyemi", "Augusta Obi"])("%s is still a passenger", (line) => {
    expect(passengerGap(`Mrs Mary ULO\n${line}`, mary)).toContain("the message also has");
  });
});

describe("a title stuck to the name (TDIS, 2026-12-26)", () => {
  it("is taken off, only where the capital shows it", () => {
    expect(splitStuckTitles("MissADA OBI\nMrJohn Obi\n1.MrsNGOZI OBI\nMasterTobi Obi\nmissADA OBI")).toBe("Miss ADA OBI\nMr John Obi\n1.Mrs NGOZI OBI\nMaster Tobi Obi\nmiss ADA OBI");
    for (const same of ["Missy Obi", "Drake Obi", "MASTERS OBI", "MRSAMUEL OBI", "Miss ADA OBI", "MrS OBI", "Msheliza OBI", "Mrs. Obi"]) expect(splitStuckTitles(same)).toBe(same);
  });
  it("isn't asked about as another passenger", () => {
    const text = "Mrs NGOZI OBI\nMr EMEKA OBI\nMissADA OBI\nMissCHIOMA OBI";
    const people = ["NGOZI", "EMEKA", "ADA", "CHIOMA"].map((firstName) => ({ firstName, lastName: "OBI" }));
    expect(passengerGap(text, people)).toBeNull();
    expect(passengerGap(text, people.slice(0, 3))).toContain("CHIOMA OBI");
  });
});
