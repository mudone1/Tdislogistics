import { createHoldGate } from "../holdGate";

/** The job row, with the two guarded updates as the database runs them. */
function row() {
  const job = { status: "RUNNING", stage: null as string | null };
  return {
    job,
    cancel: () => {
      if (job.status !== "RUNNING" || job.stage === "CREATING_HOLD") return false;
      job.status = "CANCELLED";
      return true;
    },
    jobs: {
      advance: async (_: string, stage: string) => {
        if (job.status !== "RUNNING") return false;
        job.stage = stage;
        return true;
      },
      isCancelled: async () => job.status === "CANCELLED",
    },
  };
}

describe("holdGate: a cancel stops the booking or is refused, never both ways", () => {
  it("cancelled while filling in: stops at the next step", async () => {
    const r = row();
    const gate = createHoldGate("j", r.jobs);
    gate.onStage("FILLING_PASSENGER_DETAILS");
    expect(await gate.isCancelled()).toBe(false);
    expect(r.cancel()).toBe(true);
    gate.onStage("CREATING_HOLD");
    expect(await gate.isCancelled()).toBe(true);
    expect(r.job.stage).not.toBe("CREATING_HOLD");
  });

  it("the hold is being created: the cancel is refused, and later steps don't reopen it", async () => {
    const r = row();
    const gate = createHoldGate("j", r.jobs);
    gate.onStage("CREATING_HOLD");
    expect(await gate.isCancelled()).toBe(false);
    expect(r.cancel()).toBe(false);
    gate.onStage("REVIEWING_ITINERARY"); // ValueJet reports this after saving
    expect(await gate.isCancelled()).toBe(false);
    expect(r.job.stage).toBe("CREATING_HOLD");
    expect(r.cancel()).toBe(false);
  });

  it("a database hiccup is asked again and never stops a booking", async () => {
    const r = row();
    let fail = 1;
    const gate = createHoldGate("j", { ...r.jobs, advance: async (id, s) => { if (fail-- > 0) throw new Error("db"); return r.jobs.advance(id, s); } });
    gate.onStage("CREATING_HOLD");
    expect(await gate.isCancelled()).toBe(false);
    expect(r.cancel()).toBe(false);
  });
});
