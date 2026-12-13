// Measures sign-in and first load: time from clicking Sign in to the home screen being usable, every /api request made, bytes.
import { chromium } from '/home/user/profix/node_modules/playwright/index.mjs'
const who = process.argv[2] || 'layla', label = process.argv[3] || 'run', base = process.env.BASE || 'http://localhost:4100'
const throttle = process.env.THROTTLE // e.g. "fast4g"
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome' })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Dubai' })
const page = await ctx.newPage()
const cdp = await ctx.newCDPSession(page)
await cdp.send('Network.enable')
if (throttle === 'fast4g') await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 60, downloadThroughput: 9e6 / 8, uploadThroughput: 3e6 / 8 })
if (process.env.CPU) await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.CPU) })
const reqs = new Map()
cdp.on('Network.requestWillBeSent', e => { if (e.request.url.includes('/api/')) reqs.set(e.requestId, { url: e.request.url.replace(base, ''), start: e.timestamp }) })
cdp.on('Network.loadingFinished', e => { const r = reqs.get(e.requestId); if (r) { r.bytes = e.encodedDataLength; r.end = e.timestamp } })
await page.goto(base + '/')
await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
await page.getByTestId('login-password').fill('Profix-e2e-2026')
const t0 = Date.now()
reqs.clear()
await page.getByTestId('login-submit').click()
await page.getByTestId('user-menu').waitFor({ timeout: 600000 })
const tMenu = Date.now() - t0
// books loaded: no "Loading your books" text left
await page.waitForFunction(() => !document.body.innerText.includes('Loading your books'), null, { timeout: 600000 })
const tBooks = Date.now() - t0
await page.waitForLoadState('networkidle', { timeout: 600000 })
const tIdle = Date.now() - t0
const heap = await page.evaluate(() => (performance).memory?.usedJSHeapSize ?? 0)
const list = [...reqs.values()]
const items = list.filter(r => r.url.startsWith('/api/items'))
const sum = a => a.reduce((s, r) => s + (r.bytes || 0), 0)
const slow = [...list].sort((a, b) => (b.end - b.start) - (a.end - a.start)).slice(0, 8).map(r => `${r.url.slice(0, 60)} ${((r.end - r.start) * 1000 | 0)}ms ${(r.bytes / 1024 | 0)}KB`)
await page.screenshot({ path: `/home/user/perf/shots/${label}-${who}-home.png` })
console.log(JSON.stringify({ label, who, throttle: throttle || 'none', cpu: process.env.CPU || 1, msToUserMenu: tMenu, msToBooksLoaded: tBooks, msToNetworkIdle: tIdle, apiRequests: list.length, apiKB: sum(list) / 1024 | 0,
  itemRequests: items.length, itemKB: sum(items) / 1024 | 0, heapMB: heap / 1048576 | 0, slowest: slow }, null, 1))
await browser.close()
