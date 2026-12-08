import { defineConfig, devices } from "@playwright/test";

// End-to-end QA (docs/01 §9) and the recorded feature demo.
// Runs against a production build with SAMPLE fares, using the Microsoft Edge
// that ships with Windows (no browser download needed).
//   npm run e2e    → QA suite
//   npm run demo   → records docs/demo/*.webm
const PORT = 4611;
const channel = process.env.PW_CHANNEL ?? "msedge";

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  workers: 3,
  reporter: [["list"], ["html", { outputFolder: "e2e-report", open: "never" }]],
  use: { baseURL: `http://localhost:${PORT}`, channel, trace: "retain-on-failure" },
  webServer: {
    command: `node node_modules/next/dist/bin/next start -p ${PORT}`,
    port: PORT,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { SKYLINE_FLIGHT_SOURCE: "mock", SKYLINE_SEARCH_RATE_LIMIT: "10000", NEXT_TELEMETRY_DISABLED: "1" },
  },
  projects: [
    { name: "desktop", testMatch: /qa\..*\.spec\.ts/, use: { viewport: { width: 1280, height: 800 } } },
    { name: "mobile", testMatch: /qa\.flow\.spec\.ts/, use: { ...devices["Pixel 7"], channel } },
    { name: "demo", testMatch: /demo\.spec\.ts/, timeout: 180_000 },
  ],
});
