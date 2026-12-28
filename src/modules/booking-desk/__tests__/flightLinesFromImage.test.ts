import { parseFlightLines } from "../flightLinesFromImage";

describe("flight lines read from a picture", () => {
  it("keeps the lines as copied, without anything that isn't text", () => {
    expect(parseFlightLines('```json\n{"flightRows":2,"flights":["1 . AT  586 S 29DEC ABVCMN HS1 0650 1045",null,""],"prices":["payable 1,095,875 1pc",5]}\n```')).toEqual({
      flightRows: 2,
      flights: ["1 . AT 586 S 29DEC ABVCMN HS1 0650 1045"],
      prices: ["payable 1,095,875 1pc"],
    });
  });
  it("counts the lines itself when the count is missing, and refuses what isn't JSON", () => {
    expect(parseFlightLines('{"flights":["a","b"]}').flightRows).toBe(2);
    expect(() => parseFlightLines("sorry")).toThrow();
  });
});
