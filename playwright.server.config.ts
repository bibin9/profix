import { defineConfig } from '@playwright/test'

// without a UTF-8 locale Chromium on Linux saves a file with an Arabic name as "download"
process.env.LC_ALL ||= 'C.UTF-8'

// Server mode end to end: the real API and PostgreSQL behind the screens (npx playwright test -c playwright.server.config.ts).
const executablePath = process.env.PW_CHROME || undefined
// tests written before 17 Dec read a saved document straight after saving; the list landing is tested on its own (save-lands-on-list)
const KEEP_RECORD = (origin: string) => ({ cookies: [], origins: [{ origin, localStorage: [{ name: 'profix.e2e.openAfterSave', value: '1' }, { name: 'profix.e2e.reportsOpen', value: '1' }, { name: 'profix.e2e.submitDrafts', value: '1' }] }] })
export default defineConfig({
  testDir: './e2e-server',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  // the browser is in Dubai, like the users: the screens and the server agree on today's date at any hour
  // E2E_BROWSER=firefox or webkit runs the same files in those browsers
  use: { browserName: (process.env.E2E_BROWSER ?? 'chromium') as 'chromium' | 'firefox' | 'webkit', storageState: KEEP_RECORD('http://localhost:4100'), baseURL: 'http://localhost:4100', timezoneId: 'Asia/Dubai', reducedMotion: 'reduce', launchOptions: { executablePath }, viewport: { width: 1440, height: 900 } },
  webServer: { command: 'bash e2e-server/start.sh', url: 'http://localhost:4100/api/health', reuseExistingServer: false, timeout: 240_000 },
})
