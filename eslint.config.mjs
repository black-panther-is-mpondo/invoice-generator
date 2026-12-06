import react from '@eslint-react/eslint-plugin';
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig([
  globalIgnores([
    'dist/',
    'coverage/',
    'playwright-report/',
    'test-results/',
    'output/',
    '.playwright/',
  ]),
  {
    files: ['**/*.{js,mjs,ts,tsx}'],
    extends: [js.configs.recommended],
  },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [tseslint.configs.recommended],
    rules: { '@typescript-eslint/consistent-type-imports': 'error' },
  },
  {
    files: [
      'src/**/*.{ts,tsx}',
      'tests/e2e/**/*.ts',
      'tests/performance/**/*.ts',
      'tests/ledger-browser/**/*.ts',
    ],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    extends: [react.configs.recommended, reactHooks.configs.flat.recommended],
  },
  {
    files: [
      '*.config.{mjs,ts}',
      'tests/e2e/**/*.ts',
      'tests/performance/**/*.ts',
    ],
    languageOptions: { globals: globals.node },
  },
]);
