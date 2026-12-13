// CPU profile of one step in the browser (unminified build on port 4200): node perf/profile.mjs <who> <hash-route> [action]
// action: none (open the page) | new-invoice (open New sales invoice) . Prints the functions with the most self time.
import { chromium } from 'playwright'
const [who = 'layla', route = '#/inventory/items', action = 'none'] = process.argv.slice(2)
const base = process.env.BASE || 'http://localhost:4200'
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome' })
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Dubai' })).newPage()
await page.goto(base + '/')
await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill('Profix-e2e-2026')
const cdp = await page.context().newCDPSession(page)
await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 1000 })
if (route === 'signin') await cdp.send('Profiler.start')
await page.getByTestId('login-submit').click(); await page.getByTestId('user-menu').waitFor({ timeout: 600000 })
await page.waitForFunction(() => !document.body.innerText.includes('Loading your books'), null, { timeout: 600000 })
if (route !== 'signin') {
  await page.waitForTimeout(500)
  await cdp.send('Profiler.start')
  const t0 = Date.now()
  if (action === 'reopen') {
    await page.getByTestId('branch-select').selectOption('BR-DXB'); console.log('branch ms', Date.now() - t0)
    await page.evaluate(r => { location.hash = r }, route); await page.getByText('INV-2026-00002').first().click()
    await page.locator('.drawer').last().getByText('SYN-00', { exact: false }).first().waitFor({ timeout: 600000 })
  } else if (action === 'new-invoice') { await page.evaluate(r => { location.hash = r }, route); await page.getByTestId('inv-new').click(); await page.getByTestId('so-customer').waitFor({ timeout: 600000 }) }
  else { await page.evaluate(r => { location.hash = r }, route); await page.locator('main table tbody tr, .dt tbody tr').first().waitFor({ timeout: 600000 }) }
  console.log('step ms', Date.now() - t0)
}
const { profile } = await cdp.send('Profiler.stop')
const self = new Map(), total = profile.samples.length
const byId = new Map(profile.nodes.map(n => [n.id, n]))
for (const s of profile.samples) { const n = byId.get(s); const k = `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber}`; self.set(k, (self.get(k) || 0) + 1) }
console.log('samples', total)
console.log([...self].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => `${(v / total * 100).toFixed(1).padStart(5)}%  ${k}`).join('\n'))
// who calls the top function: the stack above it, for the most common stacks
if (process.env.STACKS) {
  const parent = new Map(); for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id)
  const stacks = new Map()
  for (const s of profile.samples) { const n = byId.get(s); if (n.callFrame.functionName !== process.env.STACKS) continue
    const st = []; let p = parent.get(n.id); while (p && st.length < 12) { const pn = byId.get(p); st.push(`${pn.callFrame.functionName || '(anon)'}:${pn.callFrame.lineNumber}`); p = parent.get(p) }
    const k = st.join(' < '); stacks.set(k, (stacks.get(k) || 0) + 1) }
  console.log([...stacks].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${v}  ${k}`).join('\n'))
}
await browser.close()
