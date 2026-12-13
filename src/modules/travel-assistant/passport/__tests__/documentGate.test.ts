import { describe, it, expect, jest } from "@jest/globals";

jest.mock("../PassportParser", () => ({ parseIdDocumentImage: jest.fn(async () => ({ isIdDocument: false })) }));
jest.mock("../TicketParser", () => ({
  parseTicketImage: jest.fn(async () => ({ isTicket: true, readable: true, passengerNames: ["ADEMILUYI SARUMI"], pnr: "AGQMC8", ticketNumber: null })),
}));
jest.mock("../NoteParser", () => ({ parseNoteImage: jest.fn(async () => ({ isNote: true, readable: true, passengers: [] })) }));

import { parseUnknownDocumentImage } from "../DocumentParser";

describe("names from a ticket only on X", () => {
  it("a ticket without X: silent, and never read as a name list", async () => {
    expect(await parseUnknownDocumentImage(Buffer.from(""), "image/jpeg", { checkTicket: false, checkNote: true })).toEqual({ kind: "NONE" });
  });

  it("a ticket with X: names read", async () => {
    expect((await parseUnknownDocumentImage(Buffer.from(""), "image/jpeg", { checkTicket: true, checkNote: true })).kind).toBe("TICKET");
  });
});
