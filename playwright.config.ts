import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: "http://localhost:3100",
    trace: "on-first-retry",
  },
  webServer: {
    command:
      "TRACTIONSPEC_MODEL_TRANSPORT=mock TRACTIONSPEC_DATA_DIR=/tmp/tractionspec-playwright-$RANDOM npm run dev -- --port 3100",
    url: "http://localhost:3100",
    reuseExistingServer: true,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
