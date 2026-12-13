import { test, expect, type Page } from '@playwright/test'
import fs from 'node:fs'
/* Stream J measurements (BR-35, BR-50, BR-69): 50,000 items, documents of 100 and 200 lines. Timings are wall-clock in a real
   Chrome on this machine (4 cores, local server and PostgreSQL 16), written to $OUT (json lines). */
const PW = 'Profix-e2e-2026'
const LABEL = process.env.LABEL || 'run'
const SHOTS = `/home/user/perf/shots/${LABEL}`
fs.mkdirSync(SHOTS, { recursive: true })
const rec = (name: string, ms: number, extra: object = {}) => { const line = JSON.stringify({ label: LABEL, name, ms: Math.round(ms), ...extra }); console.log(line); fs.appendFileSync(`/home/user/perf/results-${LABEL}.jsonl`, line + '\n') }
const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${name}.png` })
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  const t0 = Date.now()
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 300_000 })
  await page.waitForFunction(() => !document.body.innerText.includes('Loading your books'), null, { timeout: 300_000 })
  rec(`sign-in ${who}`, Date.now() - t0)
}
const choose = async (page: Page, sel: ReturnType<Page['getByTestId']>, typed: string, option: RegExp | string) => {
  await sel.click()
  await page.getByTestId('select-search-input').fill(typed)
  await page.getByTestId('select-search').getByRole('option', { name: option }).first().click()
}
const picker = (page: Page) => page.getByTestId('item-picker')
const timeSearch = async (page: Page, text: string) => {
  const t0 = Date.now()
  await picker(page).getByTestId('ip-search').fill(text)
  await expect(picker(page).getByTestId('ip-list')).toHaveAttribute('data-answered', text, { timeout: 60_000 })
  await expect(picker(page).getByTestId('ip-list')).not.toHaveAttribute('aria-busy', 'true')
  const ms = Date.now() - t0
  rec(`picker search "${text}"`, ms, { found: (await picker(page).getByTestId('ip-count').textContent().catch(() => ''))?.trim() })
  return ms
}
const stockSkus: string[] = []; for (let g = 1; stockSkus.length < 1200; g++) if (g % 50 && g % 37) stockSkus.push('SYN-' + String(g).padStart(5, '0'))
test.describe.configure({ mode: 'serial' })

test('pages with 50,000 items: list, stock, valuation, low stock (Owner)', async ({ page }) => {
  await signIn(page, 'layla')
  await shot(page, '01-owner-home')
  for (const [route, name] of [['#/inventory/items', 'items list'], ['#/inventory/stock', 'stock on hand'], ['#/reports/stock-valuation', 'stock valuation report'], ['#/reports/low-stock', 'low stock report'], ['#/sales/invoices', 'sales invoices list']] as const) {
    const t0 = Date.now()
    // in the page, as a user clicks through the menu (a full page load would read the books again)
    await page.evaluate(r => { location.hash = r }, route)
    await expect(page.locator('main table tbody tr, .dt tbody tr').first()).toBeVisible({ timeout: 120_000 })
    rec(`open ${name}`, Date.now() - t0)
    await shot(page, `02-${name.replace(/ /g, '-')}`)
  }
})

test('200-line invoice: picker search, paste 200 rows, edit, totals, keyboard, save, reopen (Sales)', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.evaluate(() => { location.hash = '#/sales/invoices' })
  let t0 = Date.now()
  await page.getByTestId('inv-new').click()
  await expect(page.getByTestId('so-customer')).toBeVisible()
  rec('open new invoice form', Date.now() - t0)
  await choose(page, page.getByTestId('so-customer'), 'desert', 'Desert Rose Interiors')
  await choose(page, page.getByTestId('so-wh'), 'dubai main', /Dubai Main Warehouse/)
  t0 = Date.now()
  await page.getByTestId('line-find-items').click()
  await expect(picker(page).getByTestId('ip-search')).toBeFocused()
  rec('open item picker', Date.now() - t0)
  const searches: number[] = []
  for (const q of ['led panel', 'voltex cable', 'SYN-04567', '6290000031234', 'socket white', 'circuit breaker 32a', 'model 99', 'gridmax', 'a', 'zzzz nothing'])
    searches.push(await timeSearch(page, q))
  searches.sort((a, b) => a - b)
  rec('picker search p50', searches[Math.floor(searches.length / 2)]); rec('picker search max', searches[searches.length - 1])
  await timeSearch(page, 'socket white')
  await shot(page, '10-picker-search-socket-white')
  // 200 rows pasted from Excel
  await picker(page).getByTestId('ip-mode-paste').click()
  const rows = stockSkus.slice(600, 800).map((s, i) => `${s}\t${1 + (i % 3)}`).join('\n')
  await picker(page).getByTestId('ip-paste-text').fill(rows)
  t0 = Date.now()
  await picker(page).getByTestId('ip-paste-check').click()
  await expect(picker(page).getByTestId('ip-paste-take')).toContainText('(200)', { timeout: 60_000 })
  rec('paste 200 rows: check', Date.now() - t0)
  await shot(page, '11-paste-200-checked')
  t0 = Date.now()
  await picker(page).getByTestId('ip-paste-take').click()
  await expect(picker(page).getByTestId('ip-selected-count')).toHaveText('200', { timeout: 60_000 })
  rec('paste 200 rows: into basket', Date.now() - t0)
  t0 = Date.now()
  await picker(page).getByTestId('ip-add-selected').click()
  const dr = page.locator('.drawer').last()
  await expect(dr.locator('.line-table tbody tr')).toHaveCount(200, { timeout: 60_000 })
  rec('add 200 lines to the invoice', Date.now() - t0)
  await shot(page, '12-invoice-200-lines')
  // line editing on a 200-line document: quantity on line 150, then the total
  const total = dr.getByTestId('so-totals').locator('.pt-grand b')
  const sku150 = stockSkus[600 + 149], sku199 = stockSkus[600 + 198]
  const before = await total.textContent()
  t0 = Date.now()
  await dr.getByTestId(`qty-${sku150}`).fill('7')
  await expect(total).not.toHaveText(before!, { timeout: 30_000 })
  rec('edit qty on line 150 until the total changes', Date.now() - t0)
  // typing speed: 10 characters typed into a rate field one key at a time
  await dr.getByTestId(`amt-${sku199}`).click()
  await dr.getByTestId(`amt-${sku199}`).fill('')
  t0 = Date.now()
  await dr.getByTestId(`amt-${sku199}`).pressSequentially('1234.56', { delay: 0 })
  await expect(dr.getByTestId(`amt-${sku199}`)).toHaveValue('1234.56')
  rec('type 7 keys into a rate on line 199', Date.now() - t0, { perKeyMs: Math.round((Date.now() - t0) / 7) })
  // per-keystroke latency inside the page: input event to next paint
  const lat = await page.evaluate(async (sku) => {
    const el = document.querySelector(`[data-testid="qty-${sku}"]`) as HTMLInputElement
    const out: number[] = []
    for (let k = 0; k < 5; k++) {
      el.focus()
      const t = performance.now()
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(el, String(2 + k)); el.dispatchEvent(new Event('input', { bubbles: true }))
      await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)))
      out.push(performance.now() - t)
    }
    return out
  }, sku150)
  rec('keystroke to next paint, 200-line invoice (median of 5)', [...lat].sort((a, b) => a - b)[2], { all: lat.map(Math.round) })
  await shot(page, '13-after-edits-total')
  // keyboard: Tab order on a line, and Enter in a quantity
  await dr.getByTestId(`qty-${stockSkus[600]}`).focus()
  const focused = async () => page.evaluate(() => { const a = document.activeElement as HTMLElement; return a?.getAttribute('data-testid') || a?.getAttribute('aria-label') || a?.tagName })
  const tabs: string[] = [String(await focused())]
  for (let k = 0; k < 6; k++) { await page.keyboard.press('Tab'); tabs.push(String(await focused())) }
  rec('keyboard Tab sequence from line 1 quantity', 0, { tabs })
  await dr.getByTestId(`qty-${stockSkus[600]}`).focus()
  await page.keyboard.press('Enter')
  rec('keyboard Enter in line 1 quantity', 0, { focusAfter: await focused(), drawers: await page.locator('.drawer').count() })
  // save: click to the saved invoice on screen (includes the reload of the books)
  await dr.getByTestId(`qty-${sku150}`).fill('2')
  t0 = Date.now()
  await page.getByTestId('inv-save').click()
  const saved = page.locator('.toast').filter({ hasText: /Sales invoice INV-\d{4}-\d{5} raised/ })
  await expect(saved).toBeVisible({ timeout: 300_000 })
  rec('save 200-line invoice (to the saved message)', Date.now() - t0)
  const no = (await saved.textContent())!.match(/INV-\d{4}-\d{5}/)![0]
  await shot(page, '14-invoice-200-saved')
  // reopen from the list (the invoice is Dubai's; Aisha starts on Abu Dhabi)
  await page.getByTestId('branch-select').selectOption('BR-DXB')
  await page.evaluate(() => { location.hash = '#/sales/invoices' })
  const row = page.locator('main table tbody tr', { hasText: no })
  await page.keyboard.press('Escape')
  await expect(row).toBeVisible({ timeout: 60_000 })
  t0 = Date.now()
  await row.click()
  await expect(page.locator('.drawer').last().getByText(sku199).first()).toBeVisible({ timeout: 60_000 })
  rec('reopen the saved 200-line invoice', Date.now() - t0)
  await shot(page, '15-invoice-200-reopened')
})
