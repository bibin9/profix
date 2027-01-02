import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { drawer, get, go, kept, list, post, shot, submit, signIn, toast, uniq, type Row } from './acceptance-helpers'
import { L, xml } from '../server/tests/fixtures/tallyRealCompany'

/* 2 Jan: moving from Tally in three simple steps (Export, Check, Done), walked on the screen with a company that holds what real
   ones do. Masters first, the balances at the start date, and then the books are used: a customer pays, stock goes out. */
test.use({ actionTimeout: 10_000 }); test.describe.configure({ timeout: 240_000, mode: 'serial' }); test.beforeEach(() => forgetBranches())
const n = uniq(), CO = `Tally Move ${n}`, TALLY = `Real World ${n} LLC`
const enter = async (page: Page) => { await signIn(page, 'layla'); await page.getByTestId('company-select').selectOption({ label: CO }); await expect(toast(page)).toContainText('Now working in') }
const choose = async (page: Page, text: string, name = 'Master.xml') => { await go(page, '/#/settings/import'); await page.getByTestId('imp-src-tally').click(); await page.getByTestId('tally-file').setInputFiles({ name, mimeType: 'text/xml', buffer: Buffer.from('\ufeff' + text, 'utf16le') }) }
const noSpill = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'nothing wider than the screen').toBeLessThanOrEqual(1)
/** The balance table stays inside its card. */
const inside = async (page: Page) => expect(await page.getByTestId('tally-totals').evaluate(el => el.querySelector('table')!.getBoundingClientRect().right - el.getBoundingClientRect().right)).toBeLessThanOrEqual(1)
const PHONE = { width: 390, height: 844 }, DESK = { width: 1440, height: 900 }

test('masters first: one step at a time, nothing posted', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, '/#/settings/organization'); await page.getByTestId('co-add').click(); await page.getByTestId('co-name').fill(CO); await page.getByTestId('co-branch-code').fill('MAIN'); await page.getByTestId('co-branch-name').fill('Main Branch'); await page.getByTestId('co-save').click(); await expect(toast(page)).toContainText('created with its own books')
  await enter(page); await go(page, '/#/settings/import'); await page.getByTestId('imp-src-tally').click()
  await expect(page.getByTestId('tally-how')).toContainText('Export closing balance as opening balance')
  await expect(page.getByTestId('tally-run')).toHaveCount(0)
  await shot(page, '01-export'); await page.setViewportSize(PHONE); await noSpill(page); await shot(page, '01-export-phone'); await page.setViewportSize(DESK)
  // a file that is not from Tally
  await page.getByTestId('tally-file').setInputFiles({ name: 'x.xml', mimeType: 'text/xml', buffer: Buffer.from('<html>no</html>') })
  await expect(toast(page)).toContainText('does not look like a Tally XML export')
  await choose(page, xml(TALLY))
  await page.getByTestId('tally-bring-masters').click()
  await expect(page.getByTestId('tally-masters-note')).toBeVisible()
  await expect(page.getByTestId('tally-totals')).toHaveCount(0); await expect(page.getByTestId('tally-godowns')).toHaveCount(0); await expect(page.getByTestId('tally-how')).toHaveCount(0)
  await expect(page.getByTestId('tally-run')).toHaveText('Import masters'); await expect(page.getByTestId('tally-run')).toBeEnabled()
  await shot(page, '02-masters-only')
  await page.getByTestId('tally-run').click()
  await expect(page.getByTestId('tally-done')).toContainText('Customers: 3 added'); await expect(page.getByTestId('tally-run')).toHaveCount(0)
  await shot(page, '03-masters-done')
  expect((await get(page, '/trial-balance')).rows.reduce((s: number, r: Row) => s + Number(r.debit), 0)).toBe(0)
  await page.getByTestId('tally-open-items').click()
  await expect(page.getByText('Door Lock').first()).toBeVisible()
})

test('balances on the start date: a new warehouse without leaving, checked against Tally, then used', async ({ page }) => {
  await enter(page); await choose(page, xml(TALLY))
  await expect(page.getByTestId('tally-totals')).toContainText('Customers owe you'); await expect(page.getByTestId('tally-totals')).toContainText('Differs by')
  await expect(page.getByTestId('tally-part-customers')).toContainText('3 already here')
  // + New warehouse for the godown: the popup opens on top, the new one is chosen, the file and the date stay
  await page.getByTestId('tally-date').fill('2026-12-31')
  await page.getByTestId('tally-godown-Main Location').selectOption('__new__')
  await expect(drawer(page)).toBeVisible(); await shot(page, '04-new-warehouse')
  await drawer(page).getByTestId('wh-name').fill(`Tally Store ${n}`); await drawer(page).getByTestId('wh-code').fill(`TS${n.slice(-4)}`)
  await drawer(page).getByTestId('wh-save').click()
  await expect(page.locator('.drawer')).toHaveCount(0)
  await expect(page.getByTestId('tally-godown-Main Location').locator('option:checked')).toHaveText(`Tally Store ${n}`)
  await expect(page.getByTestId('tally-date')).toHaveValue('2026-12-31')
  await expect(page.getByTestId('tally-run')).toBeEnabled()
  await shot(page, '05-check'); await page.screenshot({ path: `${process.env.ACC_SHOTS ?? '/tmp'}/05-check-full.png`, fullPage: true })
  await page.getByTestId('tally-part-opening-stock').click(); await expect(page.getByTestId('tally-rows-opening-stock')).toContainText('10.25 SQFT'); await expect(page.getByTestId('tally-rows-opening-stock')).toContainText('126 PCS')
  await page.getByTestId('tally-part-opening-stock').scrollIntoViewIfNeeded(); await shot(page, '06-check-stock-lines')
  await page.setViewportSize(PHONE); await noSpill(page); await inside(page); await page.getByTestId('tally-steps').scrollIntoViewIfNeeded(); await shot(page, '05-check-phone'); await page.getByTestId('tally-totals').scrollIntoViewIfNeeded(); await shot(page, '06-check-phone-balances'); await page.getByTestId('tally-run').scrollIntoViewIfNeeded(); await shot(page, '07-check-phone-import'); await page.setViewportSize(DESK)
  await page.getByTestId('tally-run').click()
  await expect(page.getByTestId('tally-done')).toContainText(`${TALLY} is in PROfixs.`)
  await shot(page, '08-done'); await page.setViewportSize(PHONE); await noSpill(page); await shot(page, '08-done-phone'); await page.setViewportSize(DESK)
  await page.getByTestId('tally-open-tb').click(); await expect(page.getByText('Emirates NBD').first()).toBeVisible(); await shot(page, '09-trial-balance')
  const tb = (await get(page, '/trial-balance')).rows as Row[], of = (x: string) => { const r = tb.find(a => a.name === x)!; return Number(r.debit) - Number(r.credit) }
  expect([of('Emirates NBD'), of('Site Wages'), of('Inventory (Tally)'), of('Owner Capital')]).toEqual([50000, 3000, 700, -40000])
  expect(Math.round(tb.reduce((s, r) => s + Number(r.debit) - Number(r.credit), 0) * 100)).toBe(0)
  const wh = (await list(page, '/branches')).flatMap(b => b.warehouses as Row[]).find((w: Row) => w.name === `Tally Store ${n}`)!, stock = await list(page, '/stock')
  expect(stock.filter(s => s.wh === wh.id).map(s => Number(s.onHand)).sort((a, b) => a - b)).toEqual([7, 10.25, 40, 126])
  await go(page, '/#/finance/balances'); await expect(page.getByText('Nairobi Traders').first()).toBeVisible(); await shot(page, '10-customer-balances')
})

test('the imported books are used: part of an old invoice is received, and a box of the other unit is sold', async ({ page }) => {
  await enter(page)
  const cust = (await get(page, '/customers?q=Lump')).rows[0] as Row, before = (await list(page, '/receivables')).find(r => r.customerId === cust.id)!
  expect(before.outstanding).toBe('5000.00')
  // AED 3,000 of the two amounts that came from Tally, oldest first
  await go(page, '/#/finance/receipts'); await page.getByTestId('rcpt-new').click(); await page.getByTestId('rcpt-customer').selectOption(cust.id)
  await expect(page.getByTestId('rcpt-invoices')).toContainText('4,200.00'); await expect(page.getByTestId('rcpt-invoices')).toContainText('800.00')
  await page.getByTestId('rcpt-amount').fill('3000'); await page.getByTestId('rcpt-bank').selectOption({ label: (await page.getByTestId('rcpt-bank').locator('option').allInnerTexts()).find(x => /Emirates NBD/.test(x))! }); await shot(page, '11-receipt')
  await page.getByTestId('rcpt-save').click(); await kept(page, '11-receipt'); await submit(page, '11-receipt')
  expect((await list(page, '/receivables')).find(r => r.customerId === cust.id)!.outstanding).toBe('2000.00')
  // one box of 20 door locks: 40 pieces came from Tally, 20 are left
  const lock = (await get(page, '/items?q=Door%20Lock')).rows[0] as Row, wh = (await list(page, '/stock')).find(s => s.sku === lock.sku)!.wh
  await post(page, '/sales-invoices', { customerId: cust.id, wh, lines: [{ sku: lock.sku, qty: 20, uom: 'BOX', unitPrice: '20.00' }], deliver: true })
  expect(Number((await list(page, '/stock')).find(s => s.sku === lock.sku && s.wh === wh)!.onHand)).toBe(20)
  const tb = (await get(page, '/trial-balance')).rows as Row[]; expect(Math.round(tb.reduce((s, r) => s + Number(r.debit) - Number(r.credit), 0) * 100)).toBe(0)
})

test('the same company again: its balances are refused with the way out, and a new customer still comes in', async ({ page }) => {
  await enter(page); await choose(page, xml(TALLY, L('New Customer Co', 'Sundry Debtors', '-100.00')))
  await expect(page.getByTestId('tally-error')).toContainText('already brought in'); await expect(page.getByTestId('tally-run')).toBeDisabled()
  await shot(page, '12-again-refused')
  await page.getByTestId('tally-bring-masters').click()
  await expect(page.getByTestId('tally-error')).toHaveCount(0); await expect(page.getByTestId('tally-part-customers')).toContainText('1 new')
  await page.getByTestId('tally-run').click(); await expect(page.getByTestId('tally-done')).toContainText('Customers: 1 added')
  await page.getByTestId('tally-again').click(); await expect(page.getByTestId('tally-file')).toHaveCount(1)
})

test('Arabic, on a desktop and a phone', async ({ page }) => {
  await enter(page); 
  await page.getByRole('button', { name: 'Switch to Arabic' }).click()
  await choose(page, xml(`Arabic ${n}`))
  await expect(page.getByTestId('tally-run')).toHaveText('استيراد البيانات الرئيسية والأرصدة')
  await shot(page, '13-arabic'); await page.setViewportSize(PHONE); await noSpill(page); await shot(page, '13-arabic-phone')
  // the Owner goes back to the sample company, so the files after this one start there
  await page.setViewportSize(DESK); await page.getByTestId('company-select').selectOption({ label: (await page.getByTestId('company-select').locator('option').allInnerTexts()).find(x => /Marwa/.test(x))! }); await page.waitForTimeout(1500)
})

for (const who of ['arjun', 'yousuf', 'aisha']) test(`${who} is not an administrator: no file to choose, and the server refuses`, async ({ page }) => {
  await signIn(page, who); await go(page, '/#/settings/import')
  const tab = page.getByTestId('imp-src-tally')
  if (await tab.isVisible().catch(() => false)) { await tab.click(); await expect(page.getByTestId('tally-not-allowed')).toContainText('Only an administrator can import'); await expect(page.getByTestId('tally-file')).toHaveCount(0) }
  await shot(page, `14-${who}`)
  expect((await page.request.post('/api/import/tally', { data: { xml: xml('X') } })).status()).toBe(403)
})
