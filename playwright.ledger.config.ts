import { defineConfig, devices } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4175';
export default defineConfig({
  testDir: './tests/ledger-browser',
  outputDir: 'test-results/ledger',
  use: { baseURL },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npm run dev -- --config tests/ledger-browser/vite.config.ts',
    url: baseURL,
    reuseExistingServer: false,
  },
});
