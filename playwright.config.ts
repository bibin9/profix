import { defineConfig } from '@playwright/test'

// Uses an installed Chrome when available (PW_CHROME=/path/to/chrome), otherwise Playwright's bundled Chromium.
const executablePath = process.env.PW_CHROME || undefined
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  fullyParallel: true,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:4173', acceptDownloads: true, reducedMotion: 'reduce', launchOptions: { executablePath } },
  projects: [
    { name: '1440x900', use: { viewport: { width: 1440, height: 900 } } },
    { name: '1280x800', use: { viewport: { width: 1280, height: 800 } } },
  ],
  webServer: { command: 'npm run build && npx vite preview --port 4173 --strictPort', port: 4173, reuseExistingServer: true, timeout: 120_000 },
})
