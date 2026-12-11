import { describe, expect, it } from "vitest";
import {
  TEMPLATES,
  TEMPLATE_BY_KEY,
  fillTemplate,
  resolveTemplate,
  validateTemplate,
} from "./catalog";

describe("reply template catalogue", () => {
  it("has unique keys and every default passes its own rules", () => {
    expect(new Set(TEMPLATES.map((t) => t.key)).size).toBe(TEMPLATES.length);
    for (const t of TEMPLATES)
      expect(validateTemplate(t, t.defaultText), t.key).toEqual([]);
  });

  it("keeps the agreed wording by default", () => {
    expect(resolveTemplate("search.unreachable", new Map())).toBe(
      "Sorry, unable to reach the airline sites. Can you try again later?",
    );
    expect(resolveTemplate("general.ack", new Map())).toBe("Copy");
    expect(
      resolveTemplate("search.return_leg_failed", new Map(), {
        origin: "LOS",
        destination: "ABV",
        date: "2026-12-24",
      }),
    ).toBe(
      "Sorry, I couldn't get the return flights LOS → ABV on 2026-12-24. Send that route and date to try again.",
    );
    expect(
      TEMPLATE_BY_KEY["help.main"].defaultText.startsWith(
        "*TDIS BOT — HELP CENTER*",
      ),
    ).toBe(true);
  });

  it("uses a valid edit and fills placeholders", () => {
    const o = new Map([["deposit.invalid_option", "Pick 1–{max}, please."]]);
    expect(resolveTemplate("deposit.invalid_option", o, { max: 5 })).toBe(
      "Pick 1–5, please.",
    );
  });

  it("falls back to the default when a saved edit breaks the rules", () => {
    const o = new Map([["deposit.invalid_option", "Pick a number, please."]]); // {max} removed
    expect(resolveTemplate("deposit.invalid_option", o, { max: 5 })).toBe(
      "That's not one of the options — please reply @TDISbot with a number from 1 to 5.",
    );
  });

  it("explains what is wrong with an edit", () => {
    const def = TEMPLATE_BY_KEY["search.return_leg_failed"];
    const problems = validateTemplate(
      def,
      "No return flights to {destination} on {day}.",
    );
    expect(problems.join(" ")).toMatch(/\{day\} isn't available/);
    expect(problems.join(" ")).toMatch(/Keep \{origin\}/);
    expect(problems.join(" ")).toMatch(/Keep \{date\}/);
    expect(validateTemplate(TEMPLATE_BY_KEY["general.ack"], "  ")).toContain(
      "The message can't be empty.",
    );
    // Optional placeholders may be dropped.
    expect(
      validateTemplate(
        TEMPLATE_BY_KEY["doc.photo_error"],
        "Couldn't read that photo, please resend.",
      ),
    ).toEqual([]);
  });

  it("leaves unknown or missing values as written", () => {
    expect(fillTemplate("Hi {name}, {other}", { name: "Ada" })).toBe(
      "Hi Ada, {other}",
    );
  });
});
