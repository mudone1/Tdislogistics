import { describe, expect, it } from "vitest";
import { looksLikeDetails } from "./bookingDesk";

describe("a message while a request waits for details", () => {
  it.each(["I didnt receive ticket", "Kindly refresh your mail ma", "Have you sent it?", "abeg check am", "Good afternoon", "that is the full name"])("%s is chat, not an answer", (t) => {
    expect(looksLikeDetails(t)).toBe(false);
  });
  it.each([
    "08031234567",
    "+234 803 123 4567",
    "john@example.com",
    "Enugu Air",
    "United",
    "26 Dec",
    "Dec 26",
    "12/01",
    "tomorrow",
    "10:50am",
    "ABV LOS",
    "Mrs Grace Okafor",
    "she is Mrs",
    "Grace Okafor",
    "the adult is her mother",
    "infant dob 12/03/2026",
  ])("%s is an answer", (t) => {
    expect(looksLikeDetails(t)).toBe(true);
  });
});
