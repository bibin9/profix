import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: '.', timeout: 600_000, fullyParallel: false, workers: 1, reporter: [['list']],
  use: { baseURL: process.env.BASE || 'http://localhost:4100', timezoneId: 'Asia/Dubai', reducedMotion: 'reduce', launchOptions: { executablePath: '/usr/bin/google-chrome' }, viewport: { width: 1440, height: 900 } },
})
