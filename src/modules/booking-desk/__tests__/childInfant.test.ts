import { describe, it, expect, jest } from "@jest/globals";

jest.mock("@/modules/travel-assistant/ai/llmClient", () => ({ jsonCompletion: jest.fn() }));
jest.mock("@/lib/prisma", () => ({ prisma: {} }));

import { jsonCompletion } from "@/modules/travel-assistant/ai/llmClient";
import { adultsFirst, ageOn, missingDetails, readBookingRequest, withAge, type BookingRequest } from "../bookingRequest";

const ai = jsonCompletion as unknown as jest.Mock<(...args: unknown[]) => Promise<string>>;

describe("children and infants: date of birth after the name", () => {
  it("age on the travel date", () => {
    expect(ageOn("2024-12-20", "2026-12-19")).toBe(1);
    expect(ageOn("2024-12-20", "2026-12-20")).toBe(2);
  });

  it("under 2 is an infant, 2 to 11 a child, 12 and over stays adult", () => {
    const p = { title: null, firstName: "Amina", lastName: "Bello" };
    expect(withAge(p, "female", "2025-03-12", "2026-12-20")).toEqual({ ...p, title: "Miss", type: "INFANT", dateOfBirth: "2025-03-12" });
    expect(withAge({ ...p, title: "Mr" }, "male", "2019-01-01", "2026-12-20")).toEqual({ ...p, title: "Master", type: "CHILD", dateOfBirth: "2019-01-01" });
    expect(withAge(p, "female", "2010-01-01", "2026-12-20")).toEqual({ ...p, dateOfBirth: "2010-01-01" }); // Overland asks adults too
    expect(withAge(p, "female", "2027-01-01", "2026-12-20").dateOfBirthIssue).toMatch(/after the travel date/);
  });

  it("the lead passenger is always an adult", () => {
    const list = adultsFirst([
      { title: "Miss", firstName: "Baby", lastName: "Bello", type: "INFANT" },
      { title: "Master", firstName: "Sani", lastName: "Bello", type: "CHILD" },
      { title: "Mrs", firstName: "Aisha", lastName: "Bello" },
    ]);
    expect(list.map((p) => p.firstName)).toEqual(["Aisha", "Sani", "Baby"]);
  });

  it("reads the date of birth written after the name", async () => {
    ai.mockResolvedValueOnce(
      JSON.stringify({
        airline: "United", origin: "ABV", destination: "LOS", date: "2026-12-20",
        passengers: [
          { title: "Mrs", gender: "female", firstName: "Aisha", lastName: "Bello", dateOfBirth: null },
          { title: null, gender: "female", firstName: "Amina", lastName: "Bello", dateOfBirth: "2025-03-12" },
        ],
        phone: "08031234567", email: "a@b.com",
      })
    );
    const r = await readBookingRequest("United ABV-LOS 20 Dec\nMrs Aisha Bello\nAmina Bello 12/03/2025\n08031234567 a@b.com");
    expect(r.passengers[1]).toMatchObject({ type: "INFANT", dateOfBirth: "2025-03-12", title: "Miss" });
    expect(missingDetails(r, "2026-12-13")).toEqual([]);
  });

  it("asks for an adult for each infant", () => {
    const req: BookingRequest = {
      airline: "UNITED", airlineText: null, origin: "ABV", destination: "LOS", date: "2026-12-20", time: null, returnDate: null, returnTime: null,
      cabin: "ECONOMY", phone: "08031234567", email: "a@b.com",
      passengers: [
        { title: "Mrs", firstName: "Aisha", lastName: "Bello" },
        { title: "Miss", firstName: "Amina", lastName: "Bello", type: "INFANT", dateOfBirth: "2025-03-12" },
        { title: "Master", firstName: "Umar", lastName: "Bello", type: "INFANT", dateOfBirth: "2025-03-12" },
      ],
    };
    expect(missingDetails(req, "2026-12-13")).toEqual(["one adult for each infant (an infant sits on an adult's lap)"]);
  });
});

describe("backup passenger reader (AI gave none)", () => {
  it("reads titled lines, as in 'Mr. Nicholas Achikasim'", async () => {
    ai.mockResolvedValueOnce(JSON.stringify({ airline: "United", origin: "ABV", destination: "BNI", date: "2026-12-13", time: "2pm", passengers: [], phone: "08064205018", email: "x@gmail.com" }));
    const r = await readBookingRequest("United Nigeria airline.\n\nMr. Nicholas Achikasim\nAbuja to Benin  2pm  13/12/26.\n\nx@gmail.com\n08064205018");
    expect(r.passengers).toEqual([{ title: "Mr", firstName: "Nicholas", lastName: "Achikasim" }]);
  });

  it("works when the AI fails, and reads a date of birth at the end", async () => {
    ai.mockRejectedValueOnce(new Error("down"));
    const r = await readBookingRequest("United ABV-LOS 20/06/27\nMrs Aisha BELLO\nMiss Amina Bello 12/03/2026\n08031234567 a@b.com");
    expect(r.passengers).toEqual([
      { title: "Mrs", firstName: "Aisha", lastName: "BELLO" },
      { title: "Miss", firstName: "Amina", lastName: "Bello", type: "INFANT", dateOfBirth: "2026-03-12" },
    ]);
  });
});

import { cabinFrom } from "../bookingRequest";

describe("first class", () => {
  it("is read as its own cabin", () => {
    expect(cabinFrom("first", "")).toBe("FIRST");
    expect(cabinFrom(null, "B XeJet first class Abuja to Lagos")).toBe("FIRST");
    expect(cabinFrom(null, "business class")).toBe("BUSINESS");
  });
});
