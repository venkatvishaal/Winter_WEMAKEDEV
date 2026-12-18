import { defineConfig } from "@playwright/test";

// One browser test from docs/TESTING.md. Named *.e2e.ts so vitest does not pick it up.
export default defineConfig({
  testDir: "web/e2e",
  testMatch: "*.e2e.ts",
  timeout: 60_000,
  use: { baseURL: "http://localhost:5173", viewport: { width: 400, height: 800 }, browserName: "chromium" },
  webServer: { command: "npm run dev", url: "http://localhost:5173", reuseExistingServer: true },
});
