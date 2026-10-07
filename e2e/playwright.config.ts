import { defineConfig, devices } from "@playwright/test";

import { authFile } from "./tests/data";

// ./run.sh points this at the stack's frontend; the default is the port compose.yml publishes.
const baseURL = process.env.PLOT_E2E_BASE_URL ?? "http://localhost:18080";

export default defineConfig({
  testDir: "./tests",
  outputDir: "./artifacts/test-results",
  // One worker until the tests have shown they leave each other alone.
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: [["list"], ["html", { outputFolder: "./artifacts/report", open: "never" }]],
  use: {
    ...devices["Desktop Chrome"],
    baseURL,
    extraHTTPHeaders: { "X-Plot-Catalog-Contract": "credits-1,titles-2,publication-2,tracking-1,contributors-1,screen-3,game-3,relations-1,overview-2,items-1,structure-1,classification-1,summary-1,watches-1,library-1,preview-1,activity-1,people-1" },
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
    reducedMotion: "reduce",
    serviceWorkers: "block",
    // Slows every action down for watching a run with --headed; zero in CI.
    launchOptions: { slowMo: Number(process.env.PLOT_E2E_SLOW_MO ?? 0) },
    // CI keeps the trace of a retried test; a local run has no retries, so keep it on failure.
    trace: process.env.CI ? "on-first-retry" : "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off"
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    { name: "chromium", dependencies: ["setup"], use: { storageState: authFile("reader") } }
  ]
});
