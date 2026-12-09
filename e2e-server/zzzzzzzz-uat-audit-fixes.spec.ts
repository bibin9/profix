import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

/* UAT audit of 9 Dec 2026, three verified defects.
   UAT-001 Stock by Location said "Available quantity" but showed on hand: it now shows on hand less reserved in cells,
           totals and the export, and notes the on hand quantity where some of it is reserved.
   UAT-002 Skip to content changed the address to #main and opened Home: it now only moves focus to the screen.
   UAT-003 All reports claimed every catalogue entry as ready: the counts now come from the entries shown, with the
           ones switched off counted apart, and follow the search. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible()
}
type Row = Record<string, any>
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const sku = `AV-${Date.now() % 100000}`
const zero = `AZ-${Date.now() % 100000}`

test('UAT-001: Stock by Location shows available (on hand less reserved) in cells, totals and the export, for Owner and the Sharjah storekeeper', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, '/items', { sku, name: 'Available test panel', uom: 'PCS', category: 'Lighting', salePrice: '40' })
  await post(page, '/items', { sku: zero, name: 'Never stocked test item', uom: 'PCS', category: 'Lighting', salePrice: '10' })
  await post(page, '/adjustments', { wh: 'WH-DXB-MAIN', reason: 'found', lines: [{ sku, qty: 10, unitCost: 20 }] })
  await post(page, '/adjustments', { wh: 'WH-SHJ', reason: 'found', lines: [{ sku, qty: 6, unitCost: 20 }] })
  // a confirmed order for 3 at Dubai Main holds 3 of the 10 there
  const o = await post(page, '/sales-orders', { customerId: 'c4', wh: 'WH-DXB-MAIN', lines: [{ sku, qty: 3 }] })
  const c = await post(page, `/sales-orders/${o.id}/confirm`, {})
  expect(Number(c.lines[0].reserved)).toBe(3)
  await page.goto('/#/inventory/stock')
  await expect(page.getByRole('heading', { name: 'Stock by Location', level: 1 })).toBeVisible()
  await expect(page.locator('.page-header')).toContainText('on hand less what is reserved')
  await expect(page.getByTestId(`stock-cell-${sku}-WH-DXB-MAIN`)).toContainText(/^7\s*10 on hand$/)
  await expect(page.getByTestId(`stock-cell-${sku}-WH-DXB-MAIN`)).toHaveAttribute('title', 'On hand 10, reserved 3, available 7')
  await expect(page.getByTestId(`stock-cell-${sku}-WH-SHJ`)).toHaveText('6') // nothing reserved: no note
  await expect(page.getByTestId(`stock-total-${sku}`)).toContainText(/^13 PCS\s*16 on hand$/)
  // never stocked: a dash in each warehouse, total 0, and no note
  await expect(page.getByTestId(`stock-cell-${zero}-WH-DXB-MAIN`)).toHaveText('—')
  await expect(page.getByTestId(`stock-total-${zero}`)).toHaveText('0 PCS')
  await page.getByTestId(`stock-cell-${sku}-WH-DXB-MAIN`).scrollIntoViewIfNeeded()
  await shot(page, 'uat001-01-owner-available-with-on-hand-note')
  // the item's own panel agrees: 16 on hand, 13 available
  await page.getByTestId(`stock-cell-${sku}-WH-DXB-MAIN`).click()
  await expect(page.locator('.drawer')).toContainText('16')
  await page.keyboard.press('Escape')
  // export: the cell holds the available figure only, so the file reads 7, 6 and 13 (not 10 and 16)
  await page.getByTestId('share-export').click()
  const dl = page.waitForEvent('download')
  await page.getByTestId('share-export-html').click()
  const html = readFileSync((await (await dl).path())!).toString()
  const row = html.split('<tr').find(r => r.includes(`>${sku}<`))!
  const cells = [...row.matchAll(/<td[^>]*>([^<]*)<\/td>/g)].map(m => m[1].trim())
  expect(cells).toContain('7'); expect(cells).toContain('6'); expect(cells.some(x => /^13\b/.test(x))).toBe(true)
  expect(row).not.toContain('on hand'); expect(cells).not.toContain('10')
  // cartons and boxes switch still works
  await page.getByTestId('stock-packs').check()
  await expect(page.getByTestId(`stock-total-${sku}`)).toContainText('13')
  // the Sharjah storekeeper sees only Sharjah, where nothing is reserved
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/stock')
  await expect(page.getByTestId(`stock-cell-${sku}-WH-SHJ`)).toHaveText('6')
  await expect(page.getByTestId(`stock-cell-${sku}-WH-DXB-MAIN`)).toHaveCount(0)
  await expect(page.getByTestId(`stock-total-${sku}`)).toContainText(/^6 PCS$/)
  await page.getByTestId(`stock-cell-${sku}-WH-SHJ`).scrollIntoViewIfNeeded()
  await shot(page, 'uat001-02-storekeeper-sharjah-only')
  // delivering the order releases the hold: Dubai Main goes back to on hand = available (7 left, nothing reserved)
  await signIn(page, 'layla')
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
  await post(page, `/sales-orders/${o.id}/invoice`, { date, deliver: true })
  await page.goto('/#/inventory/stock')
  await page.getByTestId('branch-select').selectOption('all') // this browser last showed the Sharjah storekeeper's branch
  await expect(page.getByTestId(`stock-cell-${sku}-WH-DXB-MAIN`)).toHaveText('7')
  await expect(page.getByTestId(`stock-total-${sku}`)).toContainText(/^13 PCS$/)
  await page.getByTestId(`stock-cell-${sku}-WH-DXB-MAIN`).scrollIntoViewIfNeeded()
  await shot(page, 'uat001-03-after-delivery-no-hold')
})

for (const [who, route, heading] of [['layla', '/#/sales/orders', 'Sales Orders'], ['layla', '/#/reports/library', 'All reports'], ['aisha', '/#/sales/orders', 'Sales Orders'], ['arjun', '/#/finance/trial-balance', 'Trial Balance']] as const) {
  test(`UAT-002: Skip to content keeps ${heading} open and focuses it, as ${who}`, async ({ page }) => {
    await signIn(page, who)
    await page.goto(route)
    await expect(page.getByRole('heading', { level: 1 })).toContainText(heading)
    const before = page.url()
    await page.getByTestId('skip-link').focus()
    await expect(page.getByTestId('skip-link')).toBeInViewport()
    await shot(page, `uat002-${who}-${heading.replace(/\W+/g, '-').toLowerCase()}-1-skip-link-focused`)
    await page.keyboard.press('Enter')
    await expect(page.locator('main#main')).toBeFocused()
    expect(page.url()).toBe(before)
    await expect(page.getByRole('heading', { level: 1 })).toContainText(heading)
    // the next Tab stays inside the screen
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => !!document.activeElement?.closest('main'))).toBe(true)
    await shot(page, `uat002-${who}-${heading.replace(/\W+/g, '-').toLowerCase()}-2-same-screen`)
  })
}

test('UAT-002: Skip to content on a phone keeps the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  await page.goto('/#/sales/orders')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Sales Orders')
  const before = page.url()
  await page.getByTestId('skip-link').focus(); await page.keyboard.press('Enter')
  await expect(page.locator('main#main')).toBeFocused()
  expect(page.url()).toBe(before)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Sales Orders')
  await shot(page, 'uat002-phone-same-screen')
})

/** Opens every More, then counts the catalogue entries on the page: all, and those that can be opened. */
const countLibrary = async (page: Page) => {
  const closed = page.locator('.lib-more[aria-expanded="false"]')
  while (await closed.count()) await closed.first().click()
  const items = page.locator('.lib-grid .lib-item')
  const total = await items.count()
  const ready = await page.locator('.lib-grid .lib-item:not([disabled])').count()
  const areas: { said: string; ready: number; off: number }[] = []
  for (const a of await page.locator('.lib-grid .lib-area').all()) {
    areas.push({ said: (await a.locator('h3 .small').textContent())!.trim(), ready: await a.locator('.lib-item:not([disabled])').count(), off: await a.locator('.lib-item[disabled]').count() })
  }
  return { total, ready, areas }
}
const said = (ready: number, off: number) => `${ready} ready${off ? ` · ${off} off` : ''}`

for (const who of ['layla', 'aisha', 'yousuf', 'arjun', 'mariam']) {
  test(`UAT-003: All reports counts match the entries shown, as ${who}`, async ({ page }) => {
    await signIn(page, who)
    await page.goto('/#/reports/library')
    await expect(page.getByRole('heading', { name: 'All reports', level: 1 })).toBeVisible()
    const c = await countLibrary(page)
    expect(c.total).toBeGreaterThan(0)
    await expect(page.getByTestId('lib-count')).toContainText(`${c.ready} of ${c.total} standard reports ready${c.total > c.ready ? `, ${c.total - c.ready} off` : ''},`)
    for (const a of c.areas) expect(a.said).toBe(said(a.ready, a.off))
    await page.evaluate(() => window.scrollTo(0, 0)); await shot(page, `uat003-${who}-counts`)
    // a search recounts from what it finds
    await page.getByTestId('lib-search').fill('stock')
    const s = await countLibrary(page)
    await expect(page.getByTestId('lib-count')).toContainText(`${s.ready} of ${s.total} matching standard reports ready`)
    for (const a of s.areas) expect(a.said).toBe(said(a.ready, a.off))
    await page.evaluate(() => window.scrollTo(0, 0)); await shot(page, `uat003-${who}-search-stock`)
  })
}
