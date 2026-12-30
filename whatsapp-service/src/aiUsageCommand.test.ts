import { expect, it } from "vitest";
import { parseAiUsageCommand } from "./aiUsageCommand";

it("ai usage and ai limit", () => {
  for (const t of ["ai usage", "AI Usage", " ai use? ", "@2348012345678 ai usage", "ai limit"]) expect(parseAiUsageCommand(t)).toEqual({ limit: null });
  for (const t of ["ai limit 400", "AI limit to 400", "Ai Limit 400."]) expect(parseAiUsageCommand(t)).toEqual({ limit: 400 });
  expect(parseAiUsageCommand("ai limit 1,500")).toEqual({ limit: 1500 });
  for (const t of ["", "ai", "the ai usage is high", "limit 400", "ai limit 400 please ok", "Air Peace ai limit"]) expect(parseAiUsageCommand(t)).toBeNull();
});
