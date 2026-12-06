import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: { tsconfigPaths: true },
  build: { license: { fileName: 'licenses/dependencies.md' } },
  server: {
    host: '127.0.0.1',
    strictPort: true,
    watch: {
      ignored: [
        '**/coverage/**',
        '**/output/**',
        '**/playwright-report/**',
        '**/test-results/**',
      ],
    },
  },
  preview: { host: '127.0.0.1', strictPort: true },
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}'],
    coverage: {
      include: ['src/domain/**/*.ts'],
      exclude: ['src/domain/**/*.test.ts'],
    },
  },
});
