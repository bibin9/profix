import { test, expect, type Page, type BrowserContext, devices } from '@playwright/test'
import { addItem } from './add-item'
import { forgetBranches } from './branch-memory'

/* Round 13 (15 Dec): order screens on a phone, for a salesman using a normal phone.
   - iPhone (390 wide) and Android (360 wide): nothing on New sales order, New purchase order, New quotation, New invoice or
     New transfer runs off the right edge; Find items is the first, full-width button; each line card has − and + beside the
     quantity (− off at one); the price history button stays inside the card; the "where this order stands" strip is one
     short row.
   - Find items on a phone: + Add puts an item in with one tap, − and + change it, − at one takes it out, then Add selected.
   - A computer keeps its layout: no − / + and no Add buttons, Find items stays beside the scan box.
   - Help shows on a phone report page, and Esc closes the help panel (it said so, but did not).
   - Each role: sales, owner, finance, warehouse, HR. Runs last. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
const IPHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: devices['iPhone 13'].userAgent }
const ANDROID = { viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true, userAgent: devices['Pixel 7'].userAgent }
const phoneOf = (name: 'iphone' | 'android') => (name === 'iphone' ? IPHONE : ANDROID)

const signIn = async (page: Page, who: string) => {
  const r = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })
  expect(r.status(), await r.text()).toBe(200)
}
const drawer = (page: Page) => page.locator('.drawer').last()
const overflow = (page: Page, W: number) => page.evaluate(w => {
  const out: string[] = []
  for (const el of document.querySelectorAll('.drawer *')) { const r = el.getBoundingClientRect(); if (r.width && (r.right > w + 1 || r.left < -1)) out.push(`${el.tagName}.${String(el.className).slice(0, 40)} ${Math.round(r.left)}-${Math.round(r.right)}`) }
  return out
}, W)
const scan = async (page: Page, sku: string) => { await addItem(drawer(page), sku); await expect(drawer(page).getByTestId(`qty-${sku}`)).toBeVisible() }
const open = async (ctx: BrowserContext, who: string, route: string, button: RegExp) => {
  const page = await ctx.newPage()
  await signIn(page, who)
  await page.goto(route)
  await page.getByRole('button', { name: button }).first().click()
  await expect(drawer(page).getByTestId('line-find-items')).toBeVisible()
  return page
}

test.beforeEach(() => forgetBranches())

for (const name of ['iphone', 'android'] as const) {
  test(`${name}: sales (aisha) builds a sales order with Find items, + Add and the − / + buttons, and nothing runs off the screen`, async ({ browser }) => {
    const opt = phoneOf(name); const ctx = await browser.newContext({ ...opt, timezoneId: 'Asia/Dubai' })
    const page = await open(ctx, 'aisha', '/#/sales/orders', /New sales order/)
    const dr = drawer(page)
    // Find items comes first and full width, above Add item (17 Dec: the scan box is gone)
    const fi = await dr.getByTestId('line-find-items').boundingBox(); const sc = await dr.getByTestId('line-add-item').boundingBox()
    expect(fi && sc && fi.y < sc.y).toBeTruthy()
    expect(fi!.width).toBeGreaterThan(opt.viewport.width * .7)
    expect(fi!.height).toBeGreaterThanOrEqual(44)
    // the order strip is one short row
    const fs = await dr.locator('.flow-strip').boundingBox()
    expect(fs!.height).toBeLessThan(130)
    await shot(page, `r13-${name}-so-top`)
    // Find items: + Add, then + and −
    await dr.getByTestId('line-find-items').click()
    await page.locator('.ip-search input').first().fill('led')
    await expect(page.getByTestId('ip-add1-LED-12')).toBeVisible()
    await page.getByTestId('ip-add1-LED-12').click()
    await expect(page.getByTestId('ip-qty-LED-12')).toHaveValue('1')
    await expect(page.getByTestId('ip-add1-LED-12')).toHaveCount(0)
    await page.getByTestId('ip-inc-LED-12').click(); await page.getByTestId('ip-inc-LED-12').click()
    await expect(page.getByTestId('ip-qty-LED-12')).toHaveValue('3')
    await page.getByTestId('ip-dec-LED-12').click()
    await expect(page.getByTestId('ip-qty-LED-12')).toHaveValue('2')
    // − at one takes it out of the basket again
    await page.getByTestId('ip-add1-LED-06').click()
    await page.getByTestId('ip-dec-LED-06').click()
    await expect(page.getByTestId('ip-qty-LED-06')).toHaveCount(0)
    await expect(page.getByTestId('ip-add1-LED-06')).toBeVisible()
    await page.getByTestId('ip-add1-BLB-09').click()
    await shot(page, `r13-${name}-picker`)
    await page.getByTestId('ip-add-selected').click()
    await expect(dr.getByTestId('qty-LED-12')).toHaveValue('2')
    await expect(dr.getByTestId('qty-BLB-09')).toHaveValue('1')
    await expect(dr.getByTestId('qty-LED-06')).toHaveCount(0)
    // the − / + on the line: − is off at one, + adds one, the net follows
    await expect(dr.getByTestId('qty-dec-BLB-09')).toBeDisabled()
    await dr.getByTestId('qty-inc-BLB-09').click(); await dr.getByTestId('qty-inc-BLB-09').click()
    await expect(dr.getByTestId('qty-BLB-09')).toHaveValue('3')
    await expect(dr.getByTestId('qty-dec-BLB-09')).toBeEnabled()
    await dr.getByTestId('qty-dec-BLB-09').click()
    await expect(dr.getByTestId('qty-BLB-09')).toHaveValue('2')
    const unit = Number(await dr.getByTestId('amt-BLB-09').inputValue())
    await expect(dr.getByTestId('net-BLB-09')).toContainText((unit * 2).toFixed(2))
    // the price history button sits inside its card
    const card = await dr.locator('table.line-table tbody tr').last().boundingBox()
    const ph = await dr.locator('table.line-table tbody tr').last().locator('.ph-btn').boundingBox()
    if (ph) expect(ph.x + ph.width).toBeLessThanOrEqual(card!.x + card!.width + 1)
    expect(await overflow(page, opt.viewport.width)).toEqual([])
    await dr.locator('table.line-table tbody tr').first().scrollIntoViewIfNeeded()
    await shot(page, `r13-${name}-so-lines`)
    await ctx.close()
  })

  test(`${name}: owner (layla) purchase order and invoice, sales quotation and warehouse (yousuf) transfer fit the phone`, async ({ browser }) => {
    const opt = phoneOf(name)
    for (const [who, route, btn, tag] of [
      ['layla', '/#/procurement/orders', /New purchase order/, 'po'],
      ['layla', '/#/sales/invoices', /New invoice/, 'invoice'],
      ['aisha', '/#/sales/quotations', /New quotation/, 'quote'],
      ['yousuf', '/#/inventory/transfers', /New transfer/, 'transfer'],
    ] as const) {
      const ctx = await browser.newContext({ ...opt, timezoneId: 'Asia/Dubai' })
      const page = await open(ctx, who, route, btn)
      for (const sku of ['LED-12', 'BLB-09']) await scan(page, sku)
      const dr = drawer(page)
      await dr.getByTestId('qty-inc-LED-12').click()
      await expect(dr.getByTestId('qty-LED-12')).toHaveValue('2')
      expect(await overflow(page, opt.viewport.width), `${tag} as ${who}`).toEqual([])
      await dr.locator('table.line-table tbody tr').first().scrollIntoViewIfNeeded()
      await shot(page, `r13-${name}-${tag}-${who}`)
      await ctx.close()
    }
  })
}

test('computer (owner): no − / + or Add buttons, Find items stays beside the scan box', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, timezoneId: 'Asia/Dubai' })
  const page = await open(ctx, 'layla', '/#/sales/orders', /New sales order/)
  const dr = drawer(page)
  await scan(page, 'LED-12')
  await expect(dr.getByTestId('qty-inc-LED-12')).toBeHidden()
  await expect(dr.getByTestId('qty-dec-LED-12')).toBeHidden()
  const fi = await dr.getByTestId('line-find-items').boundingBox(); const sc = await dr.getByTestId('line-add-item').boundingBox()
  expect(Math.abs(fi!.y - sc!.y)).toBeLessThan(30)
  await dr.getByTestId('line-find-items').click()
  await page.locator('.ip-search input').first().fill('led')
  await expect(page.getByTestId('ip-row-LED-06')).toBeVisible()
  await expect(page.getByTestId('ip-add1-LED-06')).toBeHidden()
  await page.getByTestId('ip-tick-LED-06').check()
  await expect(page.getByTestId('ip-inc-LED-06')).toBeHidden()
  await shot(page, 'r13-desktop-picker')
  await ctx.close()
})

test('Help on a phone report page, and Esc closes the help panel (phone and computer, owner and HR)', async ({ browser }) => {
  for (const [opt, tag] of [[IPHONE, 'iphone'], [{ viewport: { width: 1366, height: 900 } }, 'desktop']] as const) {
    const ctx = await browser.newContext({ ...opt, timezoneId: 'Asia/Dubai' })
    const page = await ctx.newPage()
    await signIn(page, 'layla')
    await page.goto('/#/reports/low-stock')
    await expect(page.getByTestId('help-btn')).toBeVisible()
    await page.getByTestId('help-btn').click()
    await expect(page.getByTestId('help-panel')).toBeVisible()
    await shot(page, `r13-${tag}-report-help`)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('help-panel')).toHaveCount(0)
    await ctx.close()
  }
  // finance on a phone report, HR on a phone page: Help is there too; finance has no New invoice (sales and owner only)
  for (const [who, route, tag] of [['arjun', '/#/reports/receivables-aging', 'finance-report'], ['mariam', '/#/hr/employees', 'hr']] as const) {
    const ctx = await browser.newContext({ ...IPHONE, timezoneId: 'Asia/Dubai' })
    const page = await ctx.newPage()
    await signIn(page, who)
    await page.goto(route)
    await expect(page.getByTestId('help-btn')).toBeVisible()
    await page.getByTestId('help-btn').click()
    await expect(page.getByTestId('help-panel')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('help-panel')).toHaveCount(0)
    await shot(page, `r13-iphone-${tag}-help`)
    await ctx.close()
  }
  const ctx = await browser.newContext({ ...IPHONE, timezoneId: 'Asia/Dubai' })
  const page = await ctx.newPage()
  await signIn(page, 'arjun')
  await page.goto('/#/sales/invoices')
  await expect(page.getByRole('heading', { name: 'Invoices' })).toBeVisible()
  await expect(page.getByTestId('inv-new')).toHaveCount(0)
  await ctx.close()
})
