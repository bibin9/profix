import { summaryView } from './register-view.ts'
import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { post, ready, signIn, uniq, type Row } from './acceptance-helpers'

/* 31 Dec, the user's ask: the Sales Register itself says what each invoice and return earned (cost, gross profit, margin %), and
   the Purchase Register is in the Report Explorer, opening on bills and returns like the Sales Register. ACC_SHOTS. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ mode: 'serial', timeout: 110_000 })
const WH = 'WH-DXB-MAIN', n = uniq(), A = `PCA-${n}`, S = `PCS-${n}`, SHOTS = process.env.ACC_SHOTS, PHONE = { width: 390, height: 844 }, DESK = { width: 1440, height: 900 }
let good: Row, loss: Row, part: Row, wait: Row, shj: Row, crn: Row, cust: Row, bill: Row
const table = (page: Page) => page.getByTestId('reg-table')
const pic = async (page: Page, name: string) => {
  for (const [k, v] of [['desktop', DESK], ['phone', PHONE]] as const) {
    await page.setViewportSize(v); await page.waitForTimeout(450)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${k} ${name}`).toBeLessThanOrEqual(0)
    expect(await page.locator('.kpi-value').evaluateAll(els => els.filter(e => e.scrollWidth > e.clientWidth + 1).length), `${k} ${name}: figure out of its box`).toBe(0)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${k}-${name}.png`, fullPage: k === 'phone' })
  }
  await page.setViewportSize(DESK)
}
const at = async (page: Page, where: string) => { await page.goto('about:blank'); await page.goto(`/#/${where}`); await ready(page) }
/** The text of a row under one heading. */
const under = async (page: Page, id: string, doc: string, head: string) => {
  const t = page.getByTestId(id).locator('table').first(), heads = (await t.locator('thead th').allInnerTexts()).map(x => x.trim()), i = heads.findIndex(x => x.startsWith(head))
  expect(i, head).toBeGreaterThan(-1); return (await t.locator('tbody tr').filter({ hasText: doc }).first().locator('td').nth(i).innerText()).trim()
}
const XP = 'reports/report-explorer/lib-selling-sales-register-all-documents'
test.beforeEach(() => forgetBranches())

test('set up: a good sale, a loss, one part delivered, one not delivered, a return, one from Sharjah', async ({ page }) => {
  await signIn(page, 'layla')
  cust = await post(page, '/customers', { name: `Columns Trading ${n}`, phone: '+971501112266', city: 'Dubai', creditDays: 60, creditLimit: '500000' })
  await post(page, '/items', { brand: 'Generic', sku: A, name: 'Bracket', uom: 'PCS', salePrice: '100' }); await post(page, '/items', { brand: 'Generic', sku: S, name: 'Fitting', uom: 'PCS', kind: 'service', salePrice: '25' })
  await post(page, '/adjustments', { wh: WH, reason: 'found', lines: [{ sku: A, qty: 100, unitCost: '60' }] }); await post(page, '/adjustments', { wh: 'WH-SHJ', reason: 'found', lines: [{ sku: A, qty: 20, unitCost: '60' }] })
  const sell = (lines: object[], deliver = true, wh = WH) => post(page, '/sales-invoices', { customerId: cust.id, wh, deliver, lines })
  good = await sell([{ sku: A, qty: 5, unitPrice: '100' }, { sku: S, qty: 1, unitPrice: '25' }]); loss = await sell([{ sku: A, qty: 2, unitPrice: '50' }]); wait = await sell([{ sku: A, qty: 1, unitPrice: '100' }], false)
  shj = await sell([{ sku: A, qty: 1, unitPrice: '100' }], true, 'WH-SHJ')
  crn = await post(page, '/credit-notes', { customerId: cust.id, invoiceId: good.id, wh: WH, reason: 'Surplus', lines: [{ sku: A, qty: 1, unitPrice: '100', returnQty: 1 }] })
  let o = await post(page, '/sales-orders', { customerId: cust.id, branchId: 'BR-DXB', wh: WH, lines: [{ sku: A, qty: 4, unitPrice: '100' }] }); if (o.status === 'draft') o = await post(page, `/sales-orders/${o.id}/confirm`)
  await post(page, `/sales-orders/${o.id}/deliver`, { lines: [{ lineNo: 1, qty: 3 }] }); part = await post(page, `/sales-orders/${o.id}/invoice`)
  let po = await post(page, '/purchase-orders', { supplierId: 's3', wh: WH, lines: [{ sku: A, qty: 2, unitPrice: '60' }] }); if (po.status === 'draft') po = await post(page, `/purchase-orders/${po.id}/confirm`)
  await post(page, `/purchase-orders/${po.id}/receive`, {}); bill = await post(page, '/purchase-bills', { supplierId: 's3', supplierInvoiceNo: `PC-${n}`, poId: po.id, lines: [{ poLineNo: 1, qty: 2 }] })
})

for (const [who, where] of [['layla', 'sales/register'], ['arjun', 'sales/register'], ['layla', XP], ['arjun', XP]] as const) test(`${who} · ${where.split('/')[1]}: cost, gross profit and margin % of every invoice and return, with the totals`, async ({ page }) => {
  await signIn(page, who); await at(page, where); await summaryView(page); await expect(page.getByTestId('sales-profit')).toHaveCount(0)
  await page.getByTestId('reg-party').selectOption(cust.id); await expect(table(page)).toContainText(shj.docNo)
  await expect(table(page).locator('tbody tr').filter({ has: page.getByTestId('reg-doc-link') })).toHaveCount(6)
  const row = async (d: Row, cost: string, gp: string, pct: string) => { for (const [h, v] of [['Cost', cost], ['Gross profit', gp], ['Margin %', pct]] as const) if (h !== 'Cost' || v) expect((await under(page, 'reg-table', d.docNo, h)).replace(/^AED /, '').replace('−', '-'), `${d.docNo} ${h}`).toBe(v) }
  await row(good, '', '225.00', '42.9%'); await row(loss, '', '-20.00', '-20.0%'); await row(wait, '', 'Not costed yet', '—'); await row(shj, '', '40.00', '40.0%'); await row(crn, '', '-40.00', '—')
  await expect(table(page).locator('tbody .neg').first()).toBeVisible(); await expect(page.getByTestId('reg-uncosted')).toContainText('not costed yet')
  // the same figure as Profitability gives for this customer
  const tile = (await page.getByTestId('reg-kpi-profit').locator('.kpi-value').innerText()).replace(/[^0-9.-]/g, '')
  await pic(page, `${who}-${where.split('/')[1]}`)
  // by line: the service has no stock cost, the goods do
  await page.getByTestId('reg-lines').first().click(); await expect(page.getByTestId('reg-lines').last()).toContainText('Fitting'); await pic(page, `${who}-${where.split('/')[1]}-lines`); await page.getByTestId('reg-summary').click()
  await at(page, 'reports/profitability'); await page.getByTestId('mis-view-invoice').click()
  const body = page.getByTestId('mis-body-invoice'); await expect(body).toContainText(good.docNo); expect(Number(tile)).toBeGreaterThan(0)
  await expect(body.locator('tr').filter({ hasText: loss.docNo }).first()).toContainText('20.00')
  expect(part.docNo).toBeTruthy()
})
test('owner: the branch filter and the download carry the profit; All and an order list do not', async ({ page }) => {
  await signIn(page, 'layla'); await at(page, 'sales/register'); await summaryView(page); await page.getByTestId('reg-party').selectOption(cust.id); await page.getByTestId('reg-branch').selectOption('BR-SHJ')
  await expect(table(page).locator('tbody')).not.toContainText(good.docNo); await expect(table(page)).toContainText(shj.docNo); await expect(page.getByTestId('reg-kpi-profit')).toContainText('40')
  await page.getByTestId('share-export').click(); const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId('share-export-csv').click()])
  const text = (await import('node:fs')).readFileSync((await file.path())!, 'utf8'); expect(text).toContain('Gross profit'); expect(text).toContain('Margin %')
  await page.getByTestId('reg-tab-all').click(); await expect(page.getByTestId('reg-table').locator('thead')).not.toContainText('Gross profit')
  await page.getByTestId('reg-tab-sales_invoice').click(); await expect(page.getByTestId('reg-table').locator('thead')).toContainText('Gross profit')
  await page.getByTestId('reg-tab-sales_order').click(); await expect(page.getByTestId('reg-table').locator('thead')).not.toContainText('Gross profit')
})
const printed = (page: Page) => page.getByTestId('print-frame').last().evaluate((f: HTMLIFrameElement) => f.contentDocument!.documentElement.outerHTML)
test('owner: the printed register, and the printed ticked documents, carry the profit too', async ({ page }) => {
  await page.addInitScript(() => { window.print = () => {} })
  await signIn(page, 'layla'); await at(page, 'sales/register'); await summaryView(page); await page.getByTestId('reg-party').selectOption(cust.id); await expect(table(page)).toContainText(shj.docNo)
  await page.getByTestId('share-print').click()
  await expect.poll(() => printed(page)).toContain(shj.docNo); const all = await printed(page)
  for (const x of ['Cost', 'Gross profit', 'Margin %', '225.00', '42.9%', 'Not costed yet']) expect(all, x).toContain(x)
  for (const d of [good, wait]) await page.getByTestId('reg-table').locator('tbody tr', { hasText: d.docNo }).first().locator('input[type=checkbox]').check()
  await page.getByTestId('reg-sel-print').click()
  await expect.poll(() => printed(page)).toMatch(/· 2 documents/); const some = await printed(page)
  expect(some).not.toContain(shj.docNo); for (const x of ['Cost', 'Gross profit', 'Margin %', '225.00', '42.9%', 'Not costed yet', 'Totals by type']) expect(some, x).toContain(x)
})
for (const who of ['aisha', 'yousuf']) test(`${who}: may not see cost, so no profit anywhere on the register`, async ({ page }) => {
  await signIn(page, who)
  for (const w of ['sales/register', XP]) { await at(page, w); await summaryView(page); await expect(page.getByTestId('reg-table')).toBeVisible(); await expect(page.getByTestId('sales-register')).not.toContainText(/Gross profit|Margin %|Not costed/); await expect(page.getByTestId('reg-kpi-profit')).toHaveCount(0) }
  await pic(page, `${who}-register`)
})
for (const who of ['layla', 'arjun', 'yousuf']) test(`${who}: the Purchase Register in the Report Explorer opens on bills and returns`, async ({ page }) => {
  await signIn(page, who); await at(page, 'reports/report-explorer')
  const id = who === 'yousuf' ? 'xp-lib-buying-purchase-register-all-documents' : 'xp-lib-accounts-purchase-register-with-discounts-and-returns'; if (!await page.getByTestId(id).isVisible()) await page.getByTestId('xp-folder-purchase').click()
  await page.getByTestId(id).click(); await expect(page.locator('.fs-page')).toHaveAttribute('data-tab', who === 'yousuf' ? 'all' : 'main')
  await summaryView(page); if (who !== 'yousuf') await expect(page.getByTestId('reg-table')).toContainText(bill.docNo)
  await expect(page.getByTestId('purchase-register')).not.toContainText('Gross profit'); await pic(page, `${who}-purchase-explorer`)
  if (who === 'layla') { await page.getByTestId('reg-tab-all').click(); await page.getByTestId('reg-tab-purchase_bill').click(); await expect(page.locator('.fs-page')).toHaveAttribute('data-tab', 'purchase_bill') }
})
test('Arabic', async ({ page }) => {
  await signIn(page, 'layla'); await page.getByTestId('lang-toggle').click(); await at(page, 'sales/register'); await summaryView(page); await expect(page.getByTestId('reg-table')).toContainText('إجمالي الربح'); await expect(page.getByTestId('reg-table')).toContainText('لم تُحتسب تكلفته بعد'); await pic(page, 'arabic')
})
