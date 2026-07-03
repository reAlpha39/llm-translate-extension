import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/global-setup.mjs',
  globalTeardown: './e2e/global-teardown.mjs',
  timeout: 60_000,
  workers: 1, // shared stub state (down-mode toggle) — keep serial
  use: { trace: 'retain-on-failure' },
})
