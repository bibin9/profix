// Experiment: does a select holding 50,000 options make every forced layout slow? Time 200 text measurements on the
// stock valuation page, with the item options in the page and after taking them out.
import { chromium } from 'playwright'
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome' })
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
await page.goto('http://localhost:4100/')
await page.getByTestId('login-email').fill('layla@marwacoast.example'); await page.getByTestId('login-password').fill('Profix-e2e-2026')
await page.getByTestId('login-submit').click(); await page.getByTestId('user-menu').waitFor({ timeout: 600000 })
await page.waitForFunction(() => !document.body.innerText.includes('Loading your books'), null, { timeout: 600000 })
await page.evaluate(() => { location.hash = '#/reports/stock-valuation' })
await page.locator('main table tbody tr').first().waitFor({ timeout: 600000 })
const probe = () => page.evaluate(() => {
  const s = document.createElement('span'); s.style.position = 'absolute'; s.style.visibility = 'hidden'; document.body.appendChild(s)
  const t0 = performance.now()
  for (let k = 0; k < 200; k++) { s.textContent = 'Wiring Accessories ' + k; s.getBoundingClientRect() }
  s.remove(); return Math.round(performance.now() - t0)
})
console.log('options in page:', await page.evaluate(() => document.querySelectorAll('option').length), '200 measurements ms', await probe())
await page.evaluate(() => { for (const sel of document.querySelectorAll('select')) if (sel.options.length > 1000) { while (sel.options.length > 1) sel.remove(1) } })
console.log('options in page:', await page.evaluate(() => document.querySelectorAll('option').length), '200 measurements ms', await probe())
await browser.close()
