import { defineConfig, devices } from "@playwright/test";

// End-to-end QA for the TDIS flight search (docs/flights/01 §9) and the recorded
// feature demo. Builds the TDIS app into its own folder and serves it, then opens
// /flight with SAMPLE fares,
// using the Microsoft Edge that ships with Windows (no browser download needed).
//   npm run flights:e2e    → QA suite
//   npm run flights:demo   → records docs/flights/demo/*.webm
// Set FLIGHTS_E2E_NO_BUILD=1 to reuse the last build.
const PORT = 4611;
const channel = process.env.PW_CHANNEL ?? "msedge";
const next = "node node_modules/next/dist/bin/next";
const start = `${next} start -p ${PORT}`;

export default defineConfig({
  testDir: "src/flights/e2e",
  outputDir: "test-results/flights",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  workers: 3,
  reporter: [["list"], ["html", { outputFolder: "test-results/flights-report", open: "never" }]],
  use: { baseURL: `http://localhost:${PORT}`, channel, trace: "retain-on-failure" },
  webServer: {
    command: process.env.FLIGHTS_E2E_NO_BUILD ? start : `${next} build && ${start}`,
    url: `http://localhost:${PORT}/flight`,
    reuseExistingServer: false,
    timeout: 600_000,
    env: {
      NEXT_DIST_DIR: ".next-flights-e2e",
      TDIS_FLIGHTS_SOURCE: "mock",
      TDIS_FLIGHTS_SEARCH_RATE_LIMIT: "10000",
      NEXT_TELEMETRY_DISABLED: "1",
    },
  },
  projects: [
    { name: "desktop", testMatch: /qa\..*\.spec\.ts/, use: { viewport: { width: 1280, height: 800 } } },
    { name: "mobile", testMatch: /qa\.(flow|branding)\.spec\.ts/, use: { ...devices["Pixel 7"], channel } },
    { name: "demo", testMatch: /demo\.spec\.ts/, timeout: 180_000 },
  ],
});
