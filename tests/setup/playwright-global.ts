import { generateFixtures } from './fixtures'

// Playwright globalSetup: same generator as vitest.
export default async function globalSetup(): Promise<void> {
  await generateFixtures()
}
