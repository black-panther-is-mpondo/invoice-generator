import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// Chromium remains the default fast development path. Additional engines are
// explicit local QA runs, sharing the already-built production preview.
export default defineConfig({
  ...base,
  workers: 1,
  outputDir: 'test-results/matrix',
  projects: [
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
