import { describe, expect, it } from "@jest/globals";
import { OVERLAND_STATUS, overlandStatus } from "../overlandStatus";
import { claimed, closed, opened, openOf, OWNER_LAPSE_MS, released } from "../overlandVerification";

const T = Date.parse("2026-12-24T10:00:00Z");
const florence = { id: "2348011111111@s.whatsapp.net", name: "Florence" };
const musa = { id: "2348022222222@s.whatsapp.net", name: "Musa" };
const list = opened([], "cmy1ausph0001jv08q9yn7f3k", "hcaptcha", "the flight list", "OFFICE-PC", T);

describe("Overland's security check record", () => {
  it("belongs to one booking and opens once", () => {
    expect(list[0]).toMatchObject({ code: "OF-7F3K", kind: "hcaptcha", worker: "OFFICE-PC", assigned: null, outcome: null });
    expect(opened(list, "x", "imperva", "elsewhere", "PC", T)).toBe(list);
  });
  it("one person at a time; taken over only after it lapses", () => {
    const a = claimed(list, florence, T);
    expect(a.answer.result).toBe("yours");
    const b = claimed(a.list, musa, T + 60_000);
    expect(b.answer).toMatchObject({ result: "taken", request: { assigned: { name: "Florence" } } });
    expect(b.list).toBe(a.list);
    expect(released(a.list, musa, T).answer.result).toBe("not-yours");
    const c = claimed(a.list, musa, T + OWNER_LAPSE_MS + 1);
    expect(c.answer.result).toBe("yours");
    expect(openOf(c.list)!.events.at(-1)!.what).toContain("took over from Florence");
    expect(claimed(released(a.list, florence, T).list, musa, T).answer.result).toBe("yours");
  });
  it("records who handled it, and nothing can be taken afterwards", () => {
    const done = closed(claimed(list, florence, T).list, "completed", T + 90_000);
    expect(done[0]!.outcome).toBe("completed");
    expect(done[0]!.events.at(-1)!.what).toContain("handled by Florence (2348011111111@s.whatsapp.net)");
    expect(claimed(done, musa, T).answer.result).toBe("closed");
    expect(closed(list, "completed")[0]!.events.at(-1)!.what).toContain("nobody had taken it");
    expect(opened(done, "cmy1ausph0001jv08q9yn7f3k", "imperva", "the itinerary", "PC", T)).toHaveLength(2);
  });
});

describe("Overland booking statuses", () => {
  it("follow the booking", () => {
    const at = { ...florence, at: "" };
    const seen = [overlandStatus("PENDING", undefined, null), overlandStatus("RUNNING", "processing", { assigned: null }), overlandStatus("RUNNING", "processing", { assigned: at }), overlandStatus("RUNNING", "verification_completed", null), overlandStatus("RUNNING", "resuming", null), overlandStatus("SUCCESS", "resuming", null), overlandStatus("FAILED", "processing", { assigned: at })].map((s) => OVERLAND_STATUS[s]);
    expect(seen).toEqual(["Processing", "Verification required", "Awaiting staff", "Verification completed", "Resuming booking", "Booking held", "Booking failed"]);
  });
});
