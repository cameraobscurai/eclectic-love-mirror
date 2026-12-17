import fs from "node:fs";
import { chromium, defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  // CI gate = console + network health only.

  testMatch: [
    "console-health.spec.ts",
    "framed-tile.spec.ts",
    "stylebrief-console.spec.ts",
    "audit-pages.spec.ts",
    "quickview-view-full-page.spec.ts",
    "inventory-e2e.spec.ts",
    "family-board.spec.ts",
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
      executablePath:
        process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
        (!fs.existsSync(chromium.executablePath()) && fs.existsSync("/bin/chromium")
          ? "/bin/chromium"
          : undefined),
      args: ["--no-sandbox"],
    },
  },
});
