import { defineConfig, devices } from "@playwright/test";

const e2ePort = Number(
  process.env.PLAYWRIGHT_PORT ?? process.env.E2E_PORT ?? "3417",
);
const e2eOrigin = `http://127.0.0.1:${e2ePort}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  forbidOnly: true,
  timeout: 90_000,
  reporter: "line",
  outputDir: "./test-results",
  use: {
    baseURL: e2eOrigin,
    serviceWorkers: "block",
    trace: "off",
    screenshot: "off",
    video: "off",
    actionTimeout: 15_000,
  },
  webServer: {
    command:
      `npm run build && npx next start --hostname 127.0.0.1 --port ${e2ePort}`,
    url: e2eOrigin,
    reuseExistingServer: false,
    timeout: 240_000,
  },
  projects: [
    {
      name: "phone-360",
      testMatch: "**/mobile.spec.ts",
      use: {
        viewport: { width: 360, height: 800 },
        isMobile: true,
        hasTouch: true,
      },
    },
    {
      name: "phone-390",
      testMatch: "**/mobile.spec.ts",
      use: {
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
    {
      name: "tablet-768",
      testMatch: "**/tablet.spec.ts",
      use: {
        viewport: { width: 768, height: 1024 },
        hasTouch: true,
      },
    },
    {
      name: "desktop-1280",
      testMatch: "**/desktop.spec.ts",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 800 },
      },
    },
  ],
});
