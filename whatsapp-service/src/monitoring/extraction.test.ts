import { describe, expect, it } from "vitest";
import { assessDocument, extractionRow } from "./extraction";

describe("assessDocument", () => {
  it("a clean ticket with a PNR first is HIGH and needs no review", () => {
    const a = assessDocument(
      {
        kind: "TICKET",
        readable: true,
        reply: "ABC123\nAdeyemi Tunde\nOkafor Ada",
        passengerNames: ["Adeyemi Tunde", "Okafor Ada"],
        pnr: "ABC123",
        ticketNumber: null,
      },
      null,
      true,
    );
    expect(a).toMatchObject({
      kind: "TICKET",
      checkLevel: "HIGH",
      passengerCount: 2,
      hasPnr: true,
      needsReview: false,
    });
  });

  it("a ticket answered with a ticket number instead of a PNR is MEDIUM and reviewed", () => {
    const a = assessDocument(
      {
        kind: "TICKET",
        readable: true,
        reply: "Ticket Number: 0712345678901\nBello Musa",
        passengerNames: ["Bello Musa"],
        pnr: null,
        ticketNumber: "0712345678901",
      },
      null,
      true,
    );
    expect(a.checkLevel).toBe("MEDIUM");
    expect(a.needsReview).toBe(true);
    expect(a.checkNotes).toContain("no PNR; ticket number used instead");
  });

  it("flags a reply that does not lead with the PNR", () => {
    const a = assessDocument(
      {
        kind: "TICKET",
        readable: true,
        reply: "Passenger: Bello Musa\nABC123",
        passengerNames: ["Bello Musa"],
        pnr: "ABC123",
      },
      null,
      true,
    );
    expect(a.checkNotes).toContain("reply does not start with the PNR");
  });

  it("an ID with split names is HIGH; an unreadable one is LOW", () => {
    expect(
      assessDocument(
        {
          kind: "ID",
          readable: true,
          reply: "OKAFOR Ada",
          namesSplit: true,
          hasDateOfBirth: true,
        },
        null,
        false,
      ),
    ).toMatchObject({
      checkLevel: "HIGH",
      hasDateOfBirth: true,
      passengerCount: 1,
    });
    expect(
      assessDocument(
        { kind: "ID", readable: false, reply: "not clear" },
        null,
        false,
      ),
    ).toMatchObject({ checkLevel: "LOW", needsReview: true });
  });

  it("handwritten lists are always checked by a person", () => {
    const a = assessDocument(
      {
        kind: "NOTE",
        readable: true,
        reply: "A\nB",
        passengers: [
          { name: "A", dateOfBirth: null },
          { name: "B", dateOfBirth: "1990-01-01" },
        ],
      },
      null,
      true,
    );
    expect(a).toMatchObject({
      checkLevel: "MEDIUM",
      needsReview: true,
      passengerCount: 2,
      hasDateOfBirth: true,
    });
  });

  it("a random group photo is NONE and not reviewed; a deliberate request with nothing found is", () => {
    expect(assessDocument({ kind: "NONE" }, null, false)).toMatchObject({
      checkLevel: "NONE",
      needsReview: false,
    });
    expect(assessDocument({ kind: "NONE" }, null, true)).toMatchObject({
      checkLevel: "NONE",
      needsReview: true,
    });
  });

  it("a failed read is an ERROR at LOW", () => {
    expect(
      assessDocument(null, "Document API returned HTTP 500", true),
    ).toMatchObject({ kind: "ERROR", checkLevel: "LOW", needsReview: true });
  });
});

describe("extractionRow", () => {
  it("encrypts the reply and never stores it in clear", () => {
    const row = extractionRow(
      {
        source: "PDF",
        deliberate: true,
        page: 2,
        result: {
          kind: "TICKET",
          readable: true,
          reply: "ABC123\nBello Musa",
          passengerNames: ["Bello Musa"],
          pnr: "ABC123",
        },
        replied: true,
        durationMs: 1200,
      },
      {
        channelId: "primary",
        chatJid: "123@g.us",
        conversationKind: "GROUP",
        waMessageId: "m1",
        commanded: true,
        encrypt: (s) => (s ? `enc(${s.length})` : null),
      },
    );
    expect(row).toMatchObject({
      source: "PDF",
      page: 2,
      trigger: "COMMAND",
      replyEnc: "enc(17)",
      reviewStatus: "NOT_NEEDED",
      checkLevel: "HIGH",
    });
    expect(JSON.stringify(row)).not.toContain("Bello");
  });

  it("without a key nothing of the reply is kept", () => {
    const row = extractionRow(
      {
        source: "PHOTO",
        deliberate: false,
        result: {
          kind: "ID",
          readable: true,
          reply: "OKAFOR Ada",
          namesSplit: true,
        },
        replied: true,
        durationMs: 900,
      },
      {
        channelId: "primary",
        chatJid: "234@s.whatsapp.net",
        conversationKind: "PERSONAL",
        waMessageId: "m2",
        commanded: false,
        encrypt: () => null,
      },
    );
    expect(row.replyEnc).toBeNull();
    expect(JSON.stringify(row)).not.toContain("OKAFOR");
  });
});
