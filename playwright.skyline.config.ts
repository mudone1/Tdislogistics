import { defineConfig, devices } from "@playwright/test";

// Skyline end-to-end QA (docs/skyline/01 §9) and the recorded feature demo.
// Builds the TDIS app into its own folder and serves it, then opens Skyline on
// its subdomain (skyline.localhost → middleware → /skyline), with SAMPLE fares,
// using the Microsoft Edge that ships with Windows (no browser download needed).
//   npm run skyline:e2e    → QA suite
//   npm run skyline:demo   → records docs/skyline/demo/*.webm
// Set SKYLINE_E2E_NO_BUILD=1 to reuse the last build.
const PORT = 4611;
const channel = process.env.PW_CHANNEL ?? "msedge";
const next = "node node_modules/next/dist/bin/next";
const start = `${next} start -p ${PORT}`;

export default defineConfig({
  testDir: "src/skyline/e2e",
  outputDir: "test-results/skyline",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  workers: 3,
  reporter: [["list"], ["html", { outputFolder: "test-results/skyline-report", open: "never" }]],
  use: { baseURL: `http://skyline.localhost:${PORT}`, channel, trace: "retain-on-failure" },
  webServer: {
    command: process.env.SKYLINE_E2E_NO_BUILD ? start : `${next} build && ${start}`,
    url: `http://localhost:${PORT}/skyline`,
    reuseExistingServer: false,
    timeout: 600_000,
    env: {
      NEXT_DIST_DIR: ".next-skyline-e2e",
      SKYLINE_FLIGHT_SOURCE: "mock",
      SKYLINE_SEARCH_RATE_LIMIT: "10000",
      NEXT_TELEMETRY_DISABLED: "1",
    },
  },
  projects: [
    { name: "desktop", testMatch: /qa\..*\.spec\.ts/, use: { viewport: { width: 1280, height: 800 } } },
    { name: "mobile", testMatch: /qa\.flow\.spec\.ts/, use: { ...devices["Pixel 7"], channel } },
    { name: "demo", testMatch: /demo\.spec\.ts/, timeout: 180_000 },
  ],
});
