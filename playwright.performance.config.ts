import { defineConfig, devices } from '@playwright/test';
import app from './playwright.config';
import ledger from './playwright.ledger.config';

export default defineConfig({
  testDir: './tests/performance',
  outputDir: 'test-results/performance',
  workers: 1,
  timeout: 600_000,
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://127.0.0.1:4174/invoice-generator/',
  },
  webServer: [app.webServer!, ledger.webServer!].flat(),
});
