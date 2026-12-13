// CPU profile of saving a 200-line invoice and of what follows (unminified build on port 4200), then reopening it.
import { chromium } from 'playwright'
const base = process.env.BASE || 'http://localhost:4200'
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome' })
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Dubai' })).newPage()
await page.goto(base + '/')
await page.getByTestId('login-email').fill('aisha@marwacoast.example'); await page.getByTestId('login-password').fill('Profix-e2e-2026')
await page.getByTestId('login-submit').click(); await page.getByTestId('user-menu').waitFor({ timeout: 600000 })
await page.waitForFunction(() => !document.body.innerText.includes('Loading your books'), null, { timeout: 600000 })
await page.evaluate(() => { location.hash = '#/sales/invoices' })
await page.getByTestId('inv-new').click()
const choose = async (sel, typed, option) => { await sel.click(); await page.getByTestId('select-search-input').fill(typed); await page.getByTestId('select-search').getByRole('option', { name: option }).first().click() }
await choose(page.getByTestId('so-customer'), 'desert', 'Desert Rose Interiors')
await choose(page.getByTestId('so-wh'), 'dubai main', /Dubai Main Warehouse/)
await page.getByTestId('line-find-items').click()
const pk = page.getByTestId('item-picker')
await pk.getByTestId('ip-mode-paste').click()
const skus = []; for (let g = 1; skus.length < 1200; g++) if (g % 50 && g % 37) skus.push('SYN-' + String(g).padStart(5, '0'))
const from = Number(process.env.FROM || 900)
await pk.getByTestId('ip-paste-text').fill(skus.slice(from, from + 200).map(s => `${s}\t1`).join('\n'))
await pk.getByTestId('ip-paste-check').click(); await pk.getByTestId('ip-paste-take').click(); await pk.getByTestId('ip-add-selected').click()
await page.locator('.drawer').last().locator('.line-table tbody tr').nth(199).waitFor()
if (process.env.EDITS) {
  const dr = page.locator('.drawer').last(), list = skus.slice(from, from + 200)
  await dr.getByTestId(`qty-${list[149]}`).fill('7')
  await dr.getByTestId(`amt-${list[198]}`).click(); await dr.getByTestId(`amt-${list[198]}`).fill(''); await dr.getByTestId(`amt-${list[198]}`).pressSequentially('1234.56')
  await dr.getByTestId(`qty-${list[149]}`).fill('2')
  if (process.env.EDITS === '2') { await dr.getByTestId(`qty-${list[0]}`).focus(); await page.keyboard.press('Enter') }
}
const cdp = await page.context().newCDPSession(page)
await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 1000 }); await cdp.send('Profiler.start')
const reqs = []; page.on('requestfinished', r => { if (r.url().includes('/api/')) reqs.push([r.url().replace(base, ''), r.timing().responseEnd]) })
const t0 = Date.now()
if (process.env.TYPE) {
  const el = page.locator('.drawer').last().getByTestId(`qty-${skus[from + 150]}`)
  for (let k = 0; k < 10; k++) await el.fill(String(2 + k % 5))
  console.log('10 quantity edits ms', Date.now() - t0)
} else {
await page.getByTestId('inv-save').click()
await page.locator('.toast').last().filter({ hasText: /raised/ }).waitFor({ timeout: 600000 })
console.log('save ms', Date.now() - t0, 'api requests', reqs.length)
}
const { profile } = await cdp.send('Profiler.stop')
const self = new Map(), byId = new Map(profile.nodes.map(n => [n.id, n]))
for (const s of profile.samples) { const n = byId.get(s); const k = `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber}`; self.set(k, (self.get(k) || 0) + 1) }
console.log([...self].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, v]) => `${(v / profile.samples.length * 100).toFixed(1).padStart(5)}%  ${k}`).join('\n'))
console.log(reqs.sort((a, b) => b[1] - a[1]).slice(0, 6))
await browser.close()
