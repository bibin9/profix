import { test, expect, type Locator, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Client, 26 Dec: an item's total is on hand less committed over its warehouses, and every screen says so. PART1: Dubai Main has
   10 with an order for 30, Al Quoz has 20 free. Find items, the item card, Stock availability and Item Stock Status show nothing
   available in total while each warehouse keeps its own figures; as the Owner, Finance, the Sharjah storekeeper and Sales in
   Dubai, on a desktop and on a phone, where every figure is on the screen. Screenshots go to SHOTS_DIR when set. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const MAIN = 'WH-DXB-MAIN', AQZ = 'WH-DXB-AQZ', SHJ = 'WH-SHJ'
const n = String(Date.now()).slice(-5), PART = `PART${n}`, NAME = `Pump seal kit ${n}`
const SIZES = [['desktop', 1440, 900], ['phone', 390, 844]] as const
/** Per role: on hand, committed, available and back order in total, and the warehouses they see. */
const ROLES = [['layla', 'owner', [36, 30, 6, 0], [MAIN, AQZ, SHJ]], ['arjun', 'finance', [36, 30, 6, 0], [MAIN, AQZ, SHJ]], ['yousuf', 'warehouse-sharjah', [6, 0, 6, 0], [SHJ]], ['aisha', 'sales-dubai', [30, 30, 0, 0], [MAIN, AQZ]]] as const
const nums = async (l: Locator) => (await l.allInnerTexts()).map(x => Number(x.replace(/[^\d.]/g, '')))
/** Cells of a table outside its box: what a phone would cut off. */
const cutOff = (table: Locator) => table.evaluate(e => { const r = e.closest('.table-wrap')!.getBoundingClientRect(); return [...e.querySelectorAll('tbody td, tfoot td')].filter(c => { const b = c.getBoundingClientRect(); return b.width > 1 && (b.right > r.right + 1 || b.left < r.left - 1 || c.scrollWidth > c.clientWidth + 1) }).map(c => c.textContent) })
const pageFits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
/** Every branch the role works in; a role with a branch list and no "All branches" works in one at a time: Dubai here. */
const allBranches = async (page: Page) => {
  const b = page.getByRole('combobox', { name: 'Branch' }).first(); if (!await b.count()) return
  const names = (await b.locator('option').allInnerTexts()).map(x => x.trim()); await b.selectOption({ label: names.includes('All branches') ? 'All branches' : 'Dubai' })
}
test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())
test.afterAll(() => forgetBranches())

test('setup (owner): 10 in Dubai Main with an order for 30, 20 free in Al Quoz, 6 free in Sharjah', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, '/items', { sku: PART, name: NAME, uom: 'PCS', category: 'Lighting', salePrice: '55', stdCost: '20', reorderLevel: '8',
    openingStock: { qty: '36', unitCost: '20', stores: [{ wh: MAIN, qty: '10' }, { wh: AQZ, qty: '20' }, { wh: SHJ, qty: '6' }] } })
  const o = await post(page, '/sales-orders', { customerId: 'c2', wh: MAIN, lines: [{ sku: PART, qty: 30, unitPrice: '50' }] })
  await post(page, `/sales-orders/${o.id}/confirm`, {})
})

for (const [who, role, [onHand, committed, available, back], whs] of ROLES) for (const [size, width, height] of SIZES) {
  test(`${role}, ${size}: Item Stock Status and Stock availability agree, with nothing cut off`, async ({ page }) => {
    await page.setViewportSize({ width, height }); await signIn(page, who)
    await page.goto('/#/reports/stock-status'); await expect(page.getByRole('heading', { name: 'Item Stock Status', level: 1 })).toBeVisible(); await allBranches(page)
    const search = page.getByTestId('dt-search'); await search.fill(PART)
    const table = page.locator('[data-report="stock-status"] table.dt'), group = table.locator('tr.group-row')
    await expect(group).toHaveCount(1); await expect(table.locator('tbody tr:not(.group-row)')).toHaveCount(whs.length)
    for (const r of [group, table.locator('tfoot tr')]) expect((await nums(r.locator('td.num'))).slice(0, 4)).toEqual([onHand, committed, available, back])
    if (whs.includes(MAIN as never)) for (const [k, v] of [['onHand', 10], ['committed', 30], ['available', 0], ['backOrder', 20]] as const) expect(await nums(page.getByTestId(`ss-${k}-${PART}-${MAIN}`))).toEqual([v])
    if (size === 'phone') {
      expect(await cutOff(table)).toEqual([]); await pageFits(page)
      await expect(group).toContainText(NAME); await expect(group.locator('td.num').first()).toHaveAttribute('data-label', 'On hand')
    }
    await search.evaluate(e => e.scrollIntoView({ block: 'start' })); await page.mouse.wheel(0, -70); await page.waitForTimeout(400); await shot(page, `${role}-item-stock-status-${size}`)

    await page.goto('/#/reports/category-brand'); await expect(page.getByTestId('cat-reports')).toBeVisible()
    await page.getByTestId('cr-stock').check(); await page.getByTestId('cr-by').selectOption('item'); await expect(page.getByTestId('cr-count')).not.toContainText('Reading')
    await page.getByTestId('cr-table').getByTestId('dt-search').fill(PART)
    const row = page.getByTestId('cr-table').locator('tbody tr').first(); await expect(row).toContainText(PART)
    for (const [k, v] of [['On hand', onHand], ['Committed', committed], ['Available', available]] as const) expect(await nums(row.locator(`td[data-label="${k}"]`)), k).toEqual([v])
    await expect(row.locator('td[data-label="Below reorder"]')).toContainText('Below')
    if (size === 'phone') { expect(await cutOff(page.getByTestId('cr-table').locator('table.dt'))).toEqual([]); await pageFits(page) }
    // on hand in several units stays inside its card
    expect(await page.getByTestId('cr-kpi-stock').evaluate(e => { const v = e.querySelector('.kpi-value')!.getBoundingClientRect(), c = e.getBoundingClientRect(); return [...e.querySelectorAll('.kpi-value, .kpi-value *')].every(x => x.scrollWidth <= x.clientWidth + 1 || getComputedStyle(x).display === 'inline') && v.right <= c.right && v.bottom <= c.bottom })).toBe(true)
    await row.scrollIntoViewIfNeeded(); await shot(page, `${role}-stock-availability-${size}`)
    await row.click(); const stock = page.getByTestId('cr-item-stock').locator('table.dt'); await expect(stock.locator('tbody tr')).toHaveCount(whs.length)
    expect((await nums(stock.locator('tfoot td.num'))).slice(0, 3)).toEqual([onHand, committed, available])
    if (size === 'phone') { expect(await cutOff(stock)).toEqual([]); await pageFits(page) }
    await stock.scrollIntoViewIfNeeded(); await shot(page, `${role}-stock-availability-warehouses-${size}`)
  })
}

test('Finding the item: Sales in Dubai and the Owner see the netted total and each store beside it', async ({ page }) => {
  for (const [who, role, total, size, w, h] of [['aisha', 'sales-dubai', 0, 'desktop', 1440, 900], ['aisha', 'sales-dubai', 0, 'phone', 390, 844], ['layla', 'owner', 6, 'desktop', 1440, 900], ['layla', 'owner', 6, 'phone', 390, 844]] as const) {
    await page.setViewportSize({ width: w, height: h }); await signIn(page, who)
    await page.goto('/#/sales/quotations'); await page.getByRole('button', { name: /New quotation/ }).first().click()
    await page.locator('.drawer').last().getByTestId('line-find-items').last().click()
    const pick = page.getByTestId('item-picker'); await pick.getByTestId('ip-search').fill(PART)
    await expect(pick.getByTestId(`ip-row-${PART}`)).toBeVisible()
    await expect(pick.getByTestId(`ip-bywh-${PART}`)).toContainText('Al Quoz Store 20'); await expect(pick.getByTestId(`ip-bywh-${PART}`)).not.toContainText('Main')
    await expect(pick.getByTestId(`ip-stock-${PART}`)).toHaveText(new RegExp(`^${total} PCS`))
    if (size === 'desktop') { await pick.getByTestId(`ip-row-${PART}`).hover(); await expect(pick.getByTestId('ii-available')).toContainText(`${total} PCS`) } else await pageFits(page)
    await shot(page, `${role}-find-items-${size}`); await page.keyboard.press('Escape')
  }
})
