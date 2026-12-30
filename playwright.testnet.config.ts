/**
 * @file playwright.testnet.config.ts
 * @description Playwright config for live testnet release verification.
 * Set RELEASE_URL=https://app.0xterm.xyz to verify a live deployment; otherwise
 * serves the local static export (`out/`).
 */
import { defineConfig } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT || 4173);
const RELEASE_URL = process.env.RELEASE_URL?.trim();
const BASE_URL = RELEASE_URL || `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "e2e/release",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: "list",
  timeout: 180_000,
  expect: { timeout: 30_000 },
  use: {
    baseURL: BASE_URL,
    viewport: { width: 1280, height: 844 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure"
  },
  projects: [
    {
      name: "testnet-chromium",
      use: { browserName: "chromium" }
    }
  ],
  ...(RELEASE_URL
    ? {}
    : {
        webServer: {
          command: `python3 -m http.server ${PORT} --directory out --bind 127.0.0.1`,
          url: BASE_URL,
          reuseExistingServer: !process.env.CI,
          timeout: 120_000
        }
      })
});
