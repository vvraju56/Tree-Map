import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const port = Number(process.env.PLAYWRIGHT_PORT || 5173);
const baseURL = `http://localhost:${port}`;
const frontendDir = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  testDir: './tests',
  // The live UI suite is the single source of UI-001..UI-023 results.
  // Pin the exact filename so a legacy suite can never emit duplicate
  // (or lower-status) results for the same UI IDs.
  testMatch: /phase-16-ui\.spec\.js$/,
  testIgnore: /(^|\/)ui\.spec\.js$/,
  outputDir: './test-results',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [['list'], ['./tests/reporters/qa-reporter.mjs']],
  globalTeardown: './tests/global-teardown.mjs',
  use: {
    baseURL,
    channel: 'chrome',
    headless: true,
    actionTimeout: 20_000,
    navigationTimeout: 45_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // Video capture requires Playwright's separate ffmpeg binary; keep the
    // suite fully local with the installed Chrome channel only.
    video: 'off',
  },
  projects: [
    {
      name: 'chromium-chrome',
      use: {
        ...devices['Desktop Chrome'],
        channel: 'chrome',
        baseURL,
      },
    },
  ],
  webServer: {
    // npm 11 consumes `--host`/`--port` as npm config unless a second `--`
    // forwards them to the `vite` script; without it Vite binds only localhost.
    command: `npm run dev -- -- --host localhost --port ${port} --strictPort`,
    url: baseURL,
    cwd: frontendDir,
    reuseExistingServer: true,
    timeout: 120_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
