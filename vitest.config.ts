import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'
export default defineConfig({
  resolve: { alias: { '@shared': resolve('src/shared') } },
  test: { environment: 'node', globalSetup: ['tests/setup/fixtures.ts'], testTimeout: 90_000, hookTimeout: 90_000 }
})
