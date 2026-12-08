import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: 'tests/e2e', timeout: 240_000, workers: 1, retries: 1, reporter: 'list',
  globalSetup: './tests/setup/playwright-global.ts'
})
