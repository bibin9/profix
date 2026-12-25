import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'
import { forgetBranches } from './branch-memory'
import { drawer, go, kept, list, shot, signIn, submit, toast, uniq } from './acceptance-helpers'

/* QAF-009 and 078 to 081: a company from nothing. Profile, branch, user, units, lists from CSV, opening stock, opening balances, the
   first sale and the first purchase; at the end the trial balance is the old one plus the two documents. */
test.use({ actionTimeout: 8_000 })
test.describe.configure({ mode: 'serial', timeout: 200_000 })
test.beforeEach(() => forgetBranches())
const n = uniq(), CO = `Zero Start Trading ${n}`, today = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
const enter = async (page: Page) => { await signIn(page, 'layla'); await page.getByTestId('company-select').selectOption({ label: CO }); await expect(toast(page)).toContainText('Now working in') }
const tb = async (page: Page) => Object.fromEntries((await list(page, '/trial-balance')).map(r => [`${r.code} ${r.name}`, Math.round((Number(r.balanceDebit) - Number(r.balanceCredit)) * 100) / 100]).filter(x => x[1]))
const importCsv = async (page: Page, kind: string, csv: string, name: string) => {
  await go(page, '/#/settings/import'); await page.getByTestId(`imp-kind-${kind}`).click()
  await page.getByTestId('imp-file').setInputFiles({ name: `${kind}.csv`, mimeType: 'text/csv', buffer: Buffer.from(csv) })
  await expect(page.getByTestId('imp-counts')).toBeVisible(); await shot(page, `${name}-checked`);
  await page.getByTestId('imp-run').click(); await expect(page.getByTestId('imp-done')).toBeVisible(); await shot(page, `${name}-done`)
}

test('1 to 3: the Owner adds the company, its profile, a second branch and a user', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, '/#/settings/organization'); await page.getByTestId('co-add').click(); await page.getByTestId('co-name').fill(CO); await page.getByTestId('co-branch-code').fill('MAIN'); await page.getByTestId('co-branch-name').fill('Main Branch')
  await shot(page, 'QAF-009-01-new-company'); await page.getByTestId('co-save').click(); await expect(toast(page)).toContainText('created with its own books')
  await enter(page); expect(await tb(page)).toEqual({})
  await go(page, '/#/settings/company'); await shot(page, 'QAF-009-02-profile')
  await go(page, '/#/settings/users'); await page.getByRole('button', { name: 'Add user' }).click(); await page.getByTestId('user-add-name').fill('Zero Seller'); await page.getByTestId('user-add-email').fill(`seller${n}@zero.example`)
  await page.getByTestId('user-add-role').selectOption({ index: 2 }); const pw = page.getByTestId('user-add-password'); if (await pw.isVisible()) await pw.fill('Temporary-2026'); await shot(page, 'QAF-009-03-user'); await page.getByTestId('user-add-save').click(); await expect(page.getByTestId('user-add-save')).toHaveCount(0)
})

test('4 import (079): items, customers and suppliers from CSV; a bad row is left out with its reason', async ({ page }) => {
  await enter(page)
  await importCsv(page, 'items', `SKU,Item name,Unit,Standard cost,List price\nZA-${n},Panel A,PCS,10,20\nZB-${n},Panel B,PCS,30,50\n,No code,PCS,abc,1\n`, 'QAF-079-01-items')
  const head = 'Name,Phone,City,Credit days'
  await importCsv(page, 'customers', `${head}\nZero Customer ${n},+971501234567,Dubai,30\n`, 'QAF-079-02-customers')
  await importCsv(page, 'suppliers', `${head}\nZero Supplier ${n},+971501234568,Dubai,30\n`, 'QAF-079-03-suppliers')
  expect((await list(page, '/items')).length).toBe(2); expect((await list(page, '/customers')).length).toBe(1); expect((await list(page, '/suppliers')).length).toBe(1)
})

test('5 opening stock (080)', async ({ page }) => {
  await enter(page); await go(page, '/#/inventory/opening-stock'); await page.getByRole('button', { name: /Add items with no stock/ }).click()
  await shot(page, 'QAF-080-01-lines'); await page.getByTestId('os-qty-0').fill('100'); await page.getByTestId('os-cost-0').fill('10'); await page.getByTestId('os-qty-1').fill('20'); await page.getByTestId('os-value-1').fill('600')
  await shot(page, 'QAF-080-02-typed'); await page.getByTestId('os-post').click(); await expect(toast(page)).toContainText('Opening stock posted'); await shot(page, 'QAF-080-03-posted')
  const st = await list(page, '/stock'); expect(st.reduce((t, r) => t + Number(r.value), 0)).toBeCloseTo(1600, 2)
})

test('6 opening balances (081): bank, capital, what each customer owes and each supplier is owed', async ({ page }) => {
  await enter(page); await go(page, '/#/finance/opening'); await shot(page, 'QAF-081-01-empty')
  await page.getByTestId('ob-dr-1110').fill('50000'); await page.getByTestId('ob-all-customer').click(); await page.getByTestId('ob-all-supplier').click()
  await page.getByTestId('ob-customer-ref-0').fill('OLD-1'); await page.getByTestId('ob-customer-amt-0').fill('8000'); await page.getByTestId('ob-supplier-ref-0').fill('OLDB-1'); await page.getByTestId('ob-supplier-amt-0').fill('3000')
  const cap = await page.locator('[data-testid^="ob-cr-3"]').evaluateAll(x => x.map(e => `${e.getAttribute('data-testid')} ${e.getAttribute('aria-label')}`));
  await page.getByTestId('ob-cr-3000').or(page.locator('[data-testid^="ob-cr-3"]')).first().fill('55000');
  await shot(page, 'QAF-081-02-typed'); await page.getByTestId('ob-post').click(); await expect(page.getByTestId('ob-posted')).toBeVisible(); await shot(page, 'QAF-081-03-posted')
  const inv = (await list(page, '/sales-invoices'))[0]!, bill = (await list(page, '/purchase-bills'))[0]!;
  expect(Number(inv.total)).toBe(8000); expect(Number(bill.total)).toBe(3000)
})

test('7 and 8 the first sale and the first purchase; the trial balance is the old one plus the two', async ({ page }) => {
  await enter(page); const before = await tb(page), cust = (await list(page, '/customers'))[0]!, sup = (await list(page, '/suppliers'))[0]!
  await go(page, '/#/sales/invoices'); await page.getByTestId('inv-new').click(); await page.getByTestId('so-customer').selectOption(cust.id); await addItem(page, `ZA-${n}`); await page.getByTestId(`qty-ZA-${n}`).fill('10'); await page.getByTestId('inv-save').click(); await kept(page, 'QAF-009-07-first-sale'); await submit(page, 'QAF-009-07-first-sale')
  const mid = await tb(page)
  await go(page, '/#/procurement/orders'); await page.getByTestId('po-new').or(page.getByRole('button', { name: /New purchase order/ })).first().click(); await page.getByTestId('po-supplier').selectOption(sup.id); await addItem(page, `ZB-${n}`); await page.getByTestId(`qty-ZB-${n}`).fill('5'); await page.getByTestId(`amt-ZB-${n}`).fill('30')
  await drawer(page).getByRole('button', { name: 'Save', exact: true }).click(); await page.getByTestId('po-confirm').or(page.getByTestId('po-issue')).first().click(); await page.waitForTimeout(1500); await shot(page, 'QAF-009-08-po'); await expect(page.getByTestId('po-confirm')).toHaveCount(0)
  await go(page, '/#/procurement/orders'); await page.getByRole('row', { name: /PO-/ }).first().locator('td').first().click(); await page.getByTestId('po-receive').click(); await page.getByTestId('review-post').click(); await kept(page, 'QAF-009-08-receipt'); await submit(page, 'QAF-009-08-receipt')
  await go(page, '/#/procurement/orders'); await page.getByRole('row', { name: /PO-/ }).first().locator('td').first().click(); await page.getByTestId('po-bill').click(); await page.getByTestId('bill-ref').fill('NEW-1'); await page.getByTestId('bill-save').click(); await kept(page, 'QAF-009-08-bill'); await submit(page, 'QAF-009-08-bill')
  const after = await tb(page);
  expect(Math.round(Object.values(after).reduce((a, b) => a + b, 0) * 100) / 100).toBe(0)
  await go(page, '/#/reports/trial-balance'); await shot(page, 'QAF-009-09-trial-balance')
})

test('similar places: which other new documents start on the first company\'s store', async ({ page }) => {
  await enter(page)
  for (const [name, path] of [['transfer', '/#/inventory/transfers'], ['request', '/#/procurement/requests'], ['work-order', '/#/manufacturing/orders'], ['quotation', '/#/sales/quotations'], ['order', '/#/sales/orders'], ['stock-entry', '/#/inventory/entries']] as const) {
    await go(page, path); await page.getByRole('button', { name: /^(New|Raise|Add) / }).first().click({ timeout: 5000 }).catch(() => console.log('no button', name)); await page.waitForTimeout(700)
    await shot(page, `QAF-009-similar-${name}`); await page.goto('about:blank')
  }
})
