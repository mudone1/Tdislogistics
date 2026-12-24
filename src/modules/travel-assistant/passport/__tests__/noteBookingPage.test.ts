import { describe, it, expect, jest } from "@jest/globals";

const answer = jest.fn<() => Promise<string>>();
jest.mock("../../ai/llmClient", () => ({ visionJsonCompletion: () => answer() }));

import { parseNoteImage } from "../NoteParser";

const names = [{ name: "Amina Bello (Mrs.)", dateOfBirth: null }, { name: "Musa Bello (Mr.)", dateOfBirth: null }];
const says = (bookingPage?: boolean) => answer.mockResolvedValueOnce(JSON.stringify({ isNote: true, bookingPage, readable: true, passengers: names }));

describe("the passenger part of a booking page, no PNR in view (TDIS, 2026-12-24)", () => {
  it("without X: not a name list", async () => {
    says(true);
    expect((await parseNoteImage(Buffer.from(""), "image/png")).isNote).toBe(false);
  });

  it("with X: its names are read", async () => {
    says(true);
    expect((await parseNoteImage(Buffer.from(""), "image/png", { bookingPages: true })).passengers).toEqual(names);
  });

  it("somebody's own list: still read without X", async () => {
    says(false);
    expect((await parseNoteImage(Buffer.from(""), "image/png")).passengers).toEqual(names);
    says();
    expect((await parseNoteImage(Buffer.from(""), "image/png")).isNote).toBe(true);
  });
});
