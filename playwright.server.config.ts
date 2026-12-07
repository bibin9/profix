import { defineConfig } from '@playwright/test'

// Server mode end to end: the real API and PostgreSQL behind the screens (npx playwright test -c playwright.server.config.ts).
const executablePath = process.env.PW_CHROME || undefined
export default defineConfig({
  testDir: './e2e-server',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:4100', reducedMotion: 'reduce', launchOptions: { executablePath }, viewport: { width: 1440, height: 900 } },
  webServer: { command: 'bash e2e-server/start.sh', url: 'http://localhost:4100/api/health', reuseExistingServer: false, timeout: 240_000 },
})
