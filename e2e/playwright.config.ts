import { readFileSync } from "node:fs";

import { defineConfig, devices } from "@playwright/test";

import { authFile } from "./tests/data";

// The server's contract snapshot; compose.yml mounts it at the same path beside /e2e in the runner.
const contract = JSON.parse(readFileSync(new URL("../backend/apps/media/catalog_contract.openapi.json", import.meta.url), "utf8"));

// ./run.sh points this at the stack's frontend; the default is the port compose.yml publishes.
const baseURL = process.env.PLOT_E2E_BASE_URL ?? "http://localhost:18080";

export default defineConfig({
  testDir: "./tests",
  outputDir: "./artifacts/test-results",
  // One worker until the tests have shown they leave each other alone.
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  // A test that passes only on its retry fails the run; the retry is kept to tell flaky from broken and to
  // record its trace.
  retries: process.env.CI ? 1 : 0,
  failOnFlakyTests: Boolean(process.env.CI),
  reporter: [["list"], ["html", { outputFolder: "./artifacts/report", open: "never" }]],
  use: {
    ...devices["Desktop Chrome"],
    baseURL,
    extraHTTPHeaders: { "X-Plot-Catalog-Contract": contract.info.version },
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
    { name: "chromium", dependencies: ["setup"], use: { storageState: authFile("reader") } },
    // Tests tagged @mobile run again at phone width with touch, where dialogs and popovers lay out differently.
    {
      name: "mobile",
      dependencies: ["setup"],
      grep: /@mobile/,
      use: { storageState: authFile("reader"), viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
    }
  ]
});
