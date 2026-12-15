import { existsSync } from 'node:fs'
import { defineConfig, devices } from '@playwright/test'

const PORT = Number(process.env.PLAYWRIGHT_PORT || 5185)
const BASE_URL = `http://127.0.0.1:${PORT}`
const WS_ENDPOINT = process.env.PLAYWRIGHT_WS_ENDPOINT

// Reuse an existing `dist/` bundle when present (such as in CI after `npm run package`);
// otherwise run `npm run build` automatically so `npm run e2e` works on a clean checkout.
const previewCmd = `npx vite preview --mode mock --host 127.0.0.1 --port ${PORT} --strictPort`
const hasBuild = existsSync(new URL('./dist/index.html', import.meta.url))

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: BASE_URL,
    locale: 'en-US',
    timezoneId: 'Asia/Shanghai',
    colorScheme: 'light',
    trace: 'retain-on-failure',
    ...(WS_ENDPOINT ? { connectOptions: { wsEndpoint: WS_ENDPOINT } } : {}),
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: hasBuild ? previewCmd : `npm run build && ${previewCmd}`,
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: 60_000,
  },
})
