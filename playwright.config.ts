import { defineConfig, devices } from '@playwright/test';

const previewBase = '/invoice-generator/';
const previewPort = 4174;
const previewUrl = `http://127.0.0.1:${previewPort}${previewBase}`;

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: 'test-results/chromium',
  use: { baseURL: previewUrl },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npm run preview -- --port ${previewPort} --base ${previewBase}`,
    url: previewUrl,
    reuseExistingServer: false,
  },
});
