import fs from "node:fs";
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  // Safe public checks and isolated admin workflows; live writes require opt-in.

  testMatch: [
    "console-health.spec.ts",
    "stylebrief-console.spec.ts",
    "audit-pages.spec.ts",
    "quickview-view-full-page.spec.ts",
    "inventory-e2e.spec.ts",
    "family-board.spec.ts",
    "admin-member-isolation.spec.ts",
    "public-family-identity.spec.ts",
    "layout-visual.spec.ts",
  ],
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: [["list"]],
  snapshotPathTemplate: "{testDir}/__screenshots__/{testFileName}/{arg}{ext}",
  timeout: 90_000,
  use: {
    baseURL: "http://localhost:8080",
    trace: "retain-on-failure",
    // /bin/chromium exists in the Lovable sandbox only; CI uses the Playwright
    // build that `bunx playwright install` puts in place (same as tile-fit-harness).
    launchOptions: {
      executablePath: fs.existsSync("/bin/chromium") ? "/bin/chromium" : undefined,
      args: ["--no-sandbox"],
    },
  },
});
