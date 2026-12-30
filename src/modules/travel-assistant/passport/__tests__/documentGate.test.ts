import { describe, it, expect, jest } from "@jest/globals";

jest.mock("../PassportParser", () => ({ parseIdDocumentImage: jest.fn(async () => ({ isIdDocument: false })) }));
jest.mock("../TicketParser", () => ({
  parseTicketImage: jest.fn(async () => ({ isTicket: true, readable: true, passengerNames: ["ADEMILUYI SARUMI"], pnr: "AGQMC8", ticketNumber: null })),
}));
jest.mock("../NoteParser", () => ({ parseNoteImage: jest.fn(async () => ({ isNote: true, readable: true, passengers: [] })) }));

jest.mock("../pictureOnce", () => ({ readPictureOnce: jest.fn(async () => null) }));

import { parseUnknownDocumentImage } from "../DocumentParser";
import { parseTicketImage } from "../TicketParser";

describe("names from a ticket only on X", () => {
  it("a ticket without X: silent, and never read as a name list", async () => {
    expect(await parseUnknownDocumentImage(Buffer.from(""), "image/jpeg", { checkTicket: false, checkNote: true })).toEqual({ kind: "NONE" });
  });

  it("a booking page whose reference isn't known, without X: silent, not a name list (TDIS, 2026-12-21)", async () => {
    const { parseTicketImage } = jest.requireMock("../TicketParser") as { parseTicketImage: jest.Mock };
    parseTicketImage.mockImplementationOnce(async () => ({
      isTicket: true,
      readable: false,
      passengerNames: ["Awujola Oyekunle (Mr.)", "Ajumobi Oyekunle (Mr.)", "Jennifer Ibennah (Mrs.)"],
      pnr: null,
      ticketNumber: null,
    }));
    expect(await parseUnknownDocumentImage(Buffer.from(""), "image/jpeg", { checkTicket: false, checkNote: true })).toEqual({ kind: "NONE" });
  });

  it("a ticket with X: names read", async () => {
    expect((await parseUnknownDocumentImage(Buffer.from(""), "image/jpeg", { checkTicket: true, checkNote: true })).kind).toBe("TICKET");
  });
});

describe("a booking on hold (TDIS, 2026-12-22)", () => {
  it("its PNR is read without X", async () => {
    (parseTicketImage as jest.Mock).mockImplementationOnce((async () => ({ isTicket: true, readable: true, passengerNames: [], pnr: "1980JM", ticketNumber: null, onHold: true })) as never);
    const result = await parseUnknownDocumentImage(Buffer.from(""), "image/jpeg", { checkTicket: false, checkNote: true });
    expect(result.kind).toBe("TICKET");
  });
});
