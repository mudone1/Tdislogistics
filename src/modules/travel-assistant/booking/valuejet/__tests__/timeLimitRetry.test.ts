import { describe, it, expect, jest } from "@jest/globals";

// The browser is where the booking starts, so a launch that fails with the
// terminal's message stands in for a booking ValueJet refused.
const launch = jest.fn<() => Promise<never>>();
jest.mock("playwright", () => ({ chromium: { launch: () => launch() } }));
import { bookValueJetViaTerminal } from "../ValueJetTerminalBookOnHold";

const request = { airline: "VALUEJET", origin: "ABV", destination: "LOS", departureDate: "2026-12-21", passenger: { firstName: "A", lastName: "B", mobileNumber: "08030000000" } } as never;
const creds = { username: "u", password: "p" } as never;

describe("ValueJet time limit refused close to departure", () => {
  it("books again (with plain 8X) once", async () => {
    launch.mockReset();
    launch.mockRejectedValueOnce(new Error("The booking didn't save: > NOT ALLOWED TIME LIMIT EXCEEDED >"));
    launch.mockRejectedValueOnce(new Error("second try"));
    await expect(bookValueJetViaTerminal(creds, request)).rejects.toThrow("second try");
    expect(launch).toHaveBeenCalledTimes(2);
  });
  it("any other failure is not retried", async () => {
    launch.mockReset();
    launch.mockRejectedValueOnce(new Error("No direct ValueJet flight"));
    await expect(bookValueJetViaTerminal(creds, request)).rejects.toThrow("No direct");
    expect(launch).toHaveBeenCalledTimes(1);
  });
});
