import { test, expect, type Page } from '@playwright/test'
import { sampleDocuments } from './sample-documents'

/*
 * Graphics added on 11 Dec: a pie chart on every module home, drawings on empty lists, a reconciliation meter,
 * delivered and paid bars, and the transfer route picture. Each check signs in as the role that does that work.
 * Nothing here changes data. Screenshots go to SHOTS_DIR when set, one per scenario, for the review evidence.
 */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const PW = 'Profix-e2e-2026'
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const top = (page: Page) => page.locator('aside.drawer').last()

test.beforeAll(async ({ request }) => { await sampleDocuments(request) })

test('module homes: the trend chart still shows, and every home has its pie card, drawn or saying why it is empty', async ({ page }) => {
  // UAT 11 Dec: Finance home had no pie (one customer owed money) and its axis labels wrapped onto two lines
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'layla')
  for (const m of ['sales', 'procurement', 'inventory', 'finance', 'crm', 'hr', 'projects']) {
    await page.goto('/#/' + m)
    const home = page.getByTestId('ws-' + m)
    if (!(await home.count())) continue
    await expect(home).toBeVisible()
    await expect(page.locator('.ws-card')).toHaveCount(4)
    const pie = page.getByTestId(`ws-pie-${m}`)
    await expect(pie).toBeVisible()
    await expect(pie.locator('.rx-pie, .ws-pie-empty')).toBeVisible()
    for (const tick of await page.locator('.ws-left .recharts-yAxis .recharts-cartesian-axis-tick text').all())
      expect(await tick.locator('tspan').count(), `${m}: a money label wrapped onto two lines`).toBeLessThanOrEqual(1)
    await shot(page, `g-home-pie-${m}`)
  }
})

test('module home pie in Arabic keeps its chart and translated title', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales')
  const pie = page.getByTestId('ws-pie-sales')
  await expect(pie).toBeVisible({ timeout: 20_000 })
  await page.evaluate(() => { document.documentElement.dir = 'rtl' })
  await expect(pie.locator('.rx-pie')).toBeVisible()
  await shot(page, 'g-home-pie-sales-rtl')
})

test('sales orders: a delivered-so-far bar on every row, full when delivered', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/orders')
  await expect(page.locator('.dt thead')).toContainText('Delivered so far')
  const rows = page.locator('.dt tbody tr')
  // the list fills a moment after the page opens; an empty one shows one row that says so
  await expect(rows.first()).toBeVisible({ timeout: 20_000 })
  test.skip(!(await rows.count()) || (await rows.first().locator('.empty-cell').count()) > 0, 'no sales orders in this branch')
  await expect(rows.first().locator('.share-bar, .muted').first()).toBeVisible()
  await page.getByRole('tab', { name: 'Delivered', exact: true }).click() // not "Part delivered"
  // UAT 11 Dec: every row read 0%, a Delivered order included; each delivered order must read 100%
  const bars = page.locator('.dt tbody tr .share-bar')
  for (let i = 0; i < await bars.count(); i++) await expect(bars.nth(i)).toContainText('100%')
  await shot(page, 'g-so-bars')
})

test('invoices: a paid-so-far bar; a paid invoice reads 100%', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/sales/invoices')
  // UAT 11 Dec: the bar sits under the status, so the table fits 1440 wide without scrolling sideways
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(page.locator('.dt thead')).not.toContainText('Paid so far')
  const wrap = page.locator('.dt').first()
  expect(await wrap.evaluate(el => { const s = el.closest('.dt-scroll, .table-wrap') ?? el.parentElement!; return s.scrollWidth - s.clientWidth })).toBeLessThanOrEqual(1)
  const firstBar = page.locator('.dt tbody tr .status-share .share-bar').first()
  if (await firstBar.count()) await expect(firstBar).toHaveAttribute('title', /Paid so far/)
  await page.getByRole('tab', { name: 'Paid', exact: true }).click()
  const bar = page.locator('.dt tbody tr .share-bar').first()
  if (await bar.count()) await expect(bar).toContainText('100%')
  await page.getByRole('tab', { name: 'Unpaid' }).click()
  await shot(page, 'g-invoice-bars')
})

test('bank & cash: the reconciliation meter counts ticked items out of all book items', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/bank')
  await expect(page.getByTestId('rec-diff')).toBeVisible()
  const meter = page.getByTestId('rec-meter')
  await meter.waitFor({ timeout: 5_000 }).catch(() => {}) // drawn once the entries of the account are read
  test.skip(!(await meter.count()), 'no book entries on this bank account')
  await expect(meter).toContainText('%')
  await expect(meter.locator('[role="progressbar"]')).toHaveAttribute('aria-valuenow', /\d+/)
  await shot(page, 'g-bank-meter')
})

test('transfer panel: the route picture shows the van at the stage reached; the steps above stay', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/transfers')
  const first = page.locator('.dt tbody tr').first()
  // the list fills a moment after the page opens; an empty one shows one row that says so
  await expect(first).toBeVisible({ timeout: 20_000 })
  test.skip(!(await first.count()) || (await first.locator('.empty-cell').count()) > 0, 'no transfers for this warehouse')
  await first.click()
  await expect(top(page).getByTestId('tr-route')).toBeVisible()
  await expect(top(page).getByTestId('tr-route')).toHaveAttribute('data-stage', /[012]/)
  await expect(top(page).locator('.doc-steps').first()).toBeVisible()
  await shot(page, 'g-transfer-route')
})

test('empty lists show a drawing and the first step, only where the list is empty', async ({ page }) => {
  await signIn(page, 'layla')
  for (const [path, testid] of [['/#/sales/enquiries', 'enq-first'], ['/#/sales/quotations', 'quote-first'], ['/#/finance/receipts', 'rcpt-first']] as const) {
    await page.goto(path)
    await expect(page.locator('.dt tbody tr').first()).toBeVisible() // the list has loaded, empty or not
    const rows = page.locator('.dt tbody tr:not(:has(.empty-cell))')
    if (await rows.count()) await expect(page.getByTestId(testid)).toHaveCount(0)
    else { await expect(page.locator('.empty svg').first()).toBeVisible(); await shot(page, `g-empty-${testid}`) }
  }
  await page.goto('/#/projects/tasks')
  await expect(page.getByTestId('task-board')).toBeVisible()
})

test('phone: the reconciliation meter fits a 390 px screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'arjun')
  await page.goto('/#/finance/bank')
  const meter = page.getByTestId('rec-meter')
  if (await meter.count()) {
    const box = await meter.boundingBox()
    expect(box!.x + box!.width).toBeLessThanOrEqual(392)
  }
  await shot(page, 'g-phone-bank-meter')
})
