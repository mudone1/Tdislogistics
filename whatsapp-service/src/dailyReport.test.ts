import { describe, expect, it } from "vitest";
import { dailyReportMessage, isDailyReportCommand, readReportDay } from "./dailyReport";

const now = new Date("2026-12-22T05:00:00Z"); // 06:00 in Lagos

describe("daily report (TDIS, 2026-12-22)", () => {
  it("knows the command", () => {
    expect(isDailyReportCommand("daily report")).toBe(true);
    expect(isDailyReportCommand("Daily Report 21 Dec")).toBe(true);
    expect(isDailyReportCommand("the daily report is late")).toBe(false);
  });
  it("reads the day", () => {
    expect(readReportDay("daily report", now)).toBe("2026-12-21");
    expect(readReportDay("daily report yesterday", now)).toBe("2026-12-21");
    expect(readReportDay("daily report today", now)).toBe("2026-12-22");
    expect(readReportDay("daily report 20 Dec", now)).toBe("2026-12-20");
    expect(readReportDay("daily report 20th December", now)).toBe("2026-12-20");
    expect(readReportDay("daily report Dec 19", now)).toBe("2026-12-19");
    expect(readReportDay("daily report 18/12", now)).toBe("2026-12-18");
    expect(readReportDay("daily report 31 Dec", new Date("2027-01-02T05:00:00Z"))).toBe("2026-12-31");
    expect(readReportDay("daily report please", now)).toBeNull();
    expect(readReportDay("daily report 31/2", now)).toBeNull();
  });
  it("tells the control room, one line per airline", () => {
    const text = dailyReportMessage({
      day: "2026-12-21",
      reports: [
        { airline: "AIRPEACE", name: "Air Peace", status: "SAVED", grandTotal: 4415600, ticketCount: 18, balance: 1883611.65 },
        { airline: "AERO", name: "Aero Contractors", status: "PENDING_VERIFICATION", grandTotal: 500000, ticketCount: 3, unknownStaff: ["A9XX"], balance: null },
        { airline: "IBOM", name: "Ibom Air", duplicate: true },
        { airline: "ARIK", name: "Arik Air", error: "No Arik Air login is saved (Airline Connector)" },
      ],
    });
    expect(text).toBe(
      [
        "📊 *Daily Report, 21 Dec 2026*",
        "✅ *Air Peace*: saved, ₦4,415,600, 18 tickets\n   Balance ₦1,883,611.65",
        "⚠️ *Aero Contractors*: ₦500,000, 3 tickets, waiting for review in the Daily Report tab (staff code not known: A9XX)",
        "✅ *Ibom Air*: already in the Daily Report (same file)",
        "❌ *Arik Air*: couldn't get the report. No Arik Air login is saved (Airline Connector)",
      ].join("\n")
    );
  });
});
