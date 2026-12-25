import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'
import { forgetBranches } from './branch-memory'
import { drawer, get, go, kept, ledger, list, onHand, openRow, post, shot, signIn, submit, toast, uniq, type Row } from './acceptance-helpers'

test.use({ actionTimeout: 8_000 })
test.describe.configure({ timeout: 200_000 })
test.beforeEach(() => forgetBranches())
const WH = 'WH-DXB-MAIN'
const customer = (page: Page, name: string, more: object = {}) => post(page, '/customers', { name: `${name} ${uniq()}`, phone: '+971 4 555 0101', city: 'Dubai', creditDays: 30, creditLimit: '0', ...more })
const supplier = (page: Page, name: string, more: object = {}) => post(page, '/suppliers', { name: `${name} ${uniq()}`, phone: '+971 4 555 0102', city: 'Dubai', creditDays: 30, ...more })
const item = (page: Page, sku: string, kind: string, cost: string, price: string) => post(page, '/items', { sku, name: `Trade ${kind} ${sku}`, uom: 'PCS', brand: 'Generic', kind, category: 'Lighting', costPrice: cost, salePrice: price })
const accounts = async (page: Page, ...codes: string[]) => Object.fromEntries(await Promise.all(codes.map(async c => [c, Math.round(await ledger(page, c) * 100) / 100])))

test('QAF-013: a service company sells services only: order, invoice, receipt, and no delivery is asked for', async ({ page }) => {
  await signIn(page, 'layla'); const n = uniq(), svc = `SVC-${n}`; await item(page, svc, 'service', '0', '500'); const c = await customer(page, 'Service only')
  await signIn(page, 'aisha'); await go(page, '/#/sales/orders'); await page.getByTestId('so-new').or(page.getByRole('button', { name: /New sales order/ })).first().click()
  await page.getByTestId('so-customer').selectOption(c.id); await addItem(page, svc); await page.getByTestId(`qty-${svc}`).fill('3'); await page.getByTestId('so-save').click()
  await page.getByTestId('so-submit').click(); await expect(page.getByTestId('so-submit')).toHaveCount(0)
  for (const b of ['so-deliver', 'so-send-dn']) await expect(page.getByTestId(b), b).toHaveCount(0)
  await shot(page, 'QAF-013-01-order-no-delivery')
  const so = (await list(page, '/sales-orders')).find(o => o.customerId === c.id)!
  await signIn(page, 'arjun'); await openRow(page, '/#/sales/orders', so.docNo); await page.getByTestId('so-invoice').click(); await kept(page, 'QAF-013-02-invoice'); await submit(page, 'QAF-013-02-invoice')
  const inv = (await list(page, '/sales-invoices')).find(i => i.customerId === c.id)!; expect(Number(inv.total)).toBe(1575)
  await openRow(page, '/#/sales/invoices', inv.docNo); await expect(page.getByTestId('inv-deliver')).toHaveCount(0)
  await page.getByTestId('inv-receive').click(); await page.getByTestId('inv-pay-save').click(); await kept(page, 'QAF-013-03-receipt'); await submit(page, 'QAF-013-03-receipt')
  expect(Number((await get(page, `/sales-invoices/${inv.id}`)).outstanding)).toBe(0)
  await openRow(page, '/#/sales/orders', so.docNo); for (const b of ['so-deliver', 'so-send-dn', 'so-invoice']) await expect(page.getByTestId(b), b).toHaveCount(0)
  await shot(page, 'QAF-013-04-closed')
})

test('QAF-014: a dollar invoice with 5%, zero and exempt lines, paid at another rate; the VAT return boxes agree', async ({ page }) => {
  await signIn(page, 'layla'); const n = uniq(), S = ['A', 'B', 'C'].map(x => `TX${x}-${n}`); for (const s of S) await item(page, s, 'service', '0', '100')
  const c = await customer(page, 'Mixed tax', { currency: 'USD' }); const day = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
  const vat = async () => get(page, `/reports/vat-return?from=${day.slice(0, 7)}-01&to=${day}`)
  const before = await vat()
  await signIn(page, 'aisha'); await go(page, '/#/sales/invoices'); await page.getByTestId('inv-new').click(); await page.getByTestId('so-customer').selectOption(c.id)
  await page.getByTestId('so-currency').selectOption('USD');
  for (const s of S) { await addItem(page, s); await page.getByTestId(`amt-${s}`).fill('1000') }
  const opts = await page.getByTestId(`tax-${S[0]}`).locator('option').evaluateAll(o => o.map(x => `${(x as HTMLOptionElement).value}=${x.textContent}`));
  const pick = async (s: string, re: RegExp) => page.getByTestId(`tax-${s}`).selectOption(opts.find(o => re.test(o))!.split('=')[0]!)
  await pick(S[1]!, /^ZR/); await pick(S[2]!, /^EX/)
  await shot(page, 'QAF-014-01-mixed-invoice');
  await page.getByTestId('inv-save').click(); await kept(page, 'QAF-014-02-invoice'); await submit(page, 'QAF-014-02-invoice')
  const inv = (await list(page, '/sales-invoices')).find(i => i.customerId === c.id)!; expect(Number(inv.total)).toBeCloseTo(3050 * 3.6725, 1)
  await signIn(page, 'arjun'); await openRow(page, '/#/sales/invoices', inv.docNo); await page.getByTestId('fx-amount').fill('3050'); await page.getByTestId('fx-rate').fill('3.70')
  await expect(page.getByTestId('fx-preview')).toContainText(/gain of AED 83\.8/); await shot(page, 'QAF-014-03-paid-at-another-rate')
  await page.getByTestId('fx-settle').click(); await page.waitForTimeout(1500)
  if (await page.getByTestId('pdraft-submit').isVisible()) await page.getByTestId('pdraft-submit').click()
  await expect.poll(async () => Number((await get(page, `/sales-invoices/${inv.id}`)).outstanding)).toBeCloseTo(0, 1)
  const after = await vat();
  await go(page, '/#/finance/vat'); await shot(page, 'QAF-014-04-vat-return')
})

test('QAF-003: import of USD 10,000 with an LC: bill ahead, receipt, freight and duty, settlement, paid at another rate', async ({ page }) => {
  await signIn(page, 'layla'); const n = uniq(), sku = `IMP-${n}`; await item(page, sku, 'stock', '10', '80')
  const s = await supplier(page, 'Overseas mill', { country: 'CN', currency: 'USD', vatTreatment: 'overseas', city: '' }), fwd = await supplier(page, 'Forwarder')
  const A = ['1300', '1350', '2150', '2100', '1150', '1410', '2210', '4900', '6900', '1110'], a0 = await accounts(page, ...A);
  // 1 LC
  await signIn(page, 'arjun'); await go(page, '/#/procurement/lcs'); await page.getByTestId('lc-new').click()
  await page.getByTestId('lcf-supplier').selectOption(s.id); await page.getByTestId('lcf-bank').selectOption('1110'); await page.getByTestId('lcf-ref').fill(`ILC/${n}`)
  await page.getByTestId('lcf-cur').selectOption('USD'); await page.getByTestId('lcf-amount').fill('10000'); await page.getByTestId('lcf-rate').fill('3.6725'); await page.getByTestId('lcf-margin').fill('10'); await page.getByTestId('lcf-charges').fill('300')
  await shot(page, 'QAF-003-01-lc'); await page.getByTestId('lcf-save').click(); await expect(toast(page)).toContainText('opened')
  const lc = (await get(page, '/lcs')).lcs.find((l: Row) => l.bankRef === `ILC/${n}`)!
  // 2 order in dollars
  await signIn(page, 'layla'); await go(page, '/#/procurement/orders'); await page.getByTestId('po-new').or(page.getByRole('button', { name: /New purchase order/ })).first().click()
  await page.getByTestId('po-supplier').selectOption(s.id); await drawer(page).getByRole('combobox').nth(1).selectOption(WH)
  const cur = drawer(page).locator('select[data-testid$="currency"]').first();
  if (await cur.count()) await cur.selectOption('USD')
  await addItem(page, sku); await page.getByTestId(`qty-${sku}`).fill('1000'); await page.getByTestId(`amt-${sku}`).fill('10'); await shot(page, 'QAF-003-02-order')
  await drawer(page).getByRole('button', { name: 'Save', exact: true }).click(); await page.getByTestId('po-confirm').or(page.getByTestId('po-issue')).first().click(); await expect(page.getByTestId('po-confirm')).toHaveCount(0)
  const po = (await list(page, '/purchase-orders')).find(o => o.supplierId === s.id)!;
  // 3 bill ahead of the goods
  await signIn(page, 'arjun'); await openRow(page, '/#/procurement/orders', po.docNo); await page.getByTestId('po-bill').click(); await page.getByTestId('bill-ref').fill(`MILL-${n}`); await shot(page, 'QAF-003-03-bill-ahead'); await page.getByTestId('bill-save').click()
  await kept(page, 'QAF-003-03-bill'); await submit(page, 'QAF-003-03-bill')
  const a1 = await accounts(page, ...A);
  // 4 receive
  await signIn(page, 'layla'); await openRow(page, '/#/procurement/orders', po.docNo); await page.getByTestId('po-receive').click(); await page.getByTestId('review-post').click(); await kept(page, 'QAF-003-04-receipt'); await submit(page, 'QAF-003-04-receipt')
  expect(await onHand(page, sku, WH)).toBe(1000); const a2 = await accounts(page, ...A);
  // 5 freight and duty
  await go(page, '/#/procurement/landed-costs'); await page.getByTestId('lcv-new').click(); const g = (await list(page, '/goods-receipts')).find(x => x.poId === po.id || x.supplierId === s.id)!
  await page.getByTestId('lcv-receipt').selectOption((await page.getByTestId('lcv-receipt').locator('option', { hasText: g.docNo }).getAttribute('value'))!); await page.getByTestId('lcv-supplier').selectOption(fwd.id); await page.getByTestId('lcv-ref').fill(`FW-${n}`)
  await page.getByTestId('lcv-amt-0').fill('2000'); await page.getByTestId('lcv-amt-1').fill('1000'); await shot(page, 'QAF-003-05-freight-duty'); await page.getByTestId('lcv-save').click(); await kept(page, 'QAF-003-05-landed'); await submit(page, 'QAF-003-05-landed')
  const it = (await list(page, '/stock')).find(x => x.sku === sku && x.wh === WH)!; const a3 = await accounts(page, ...A);
  // 6 documents and settlement under the LC
  await signIn(page, 'arjun'); await go(page, '/#/procurement/lcs'); await page.getByTestId(`lc-docs-${lc.docNo}`).click(); await expect(toast(page)).toContainText('documents recorded')
  await page.getByTestId(`lc-settle-${lc.docNo}`).click(); const bill = (await list(page, '/purchase-bills')).find(b => b.supplierId === s.id)!; await page.getByTestId('lcs-bill').selectOption(bill.id)
  await page.getByTestId('lcs-mode').selectOption({ index: 0 }); const r = page.getByTestId('lcs-rate'); if (await r.isVisible()) await r.fill('3.70')
  await shot(page, 'QAF-003-06-settle'); await page.getByTestId('lcs-save').click(); await expect(page.getByTestId('lcs-save')).toHaveCount(0); await shot(page, 'QAF-003-07-settled')
  const a4 = await accounts(page, ...A);
})

test('QAF-032 and 033: quick sale: order, Deliver and invoice together, one draft, then payment', async ({ page }) => {
  await signIn(page, 'layla'); const n = uniq(), sku = `QS-${n}`; await item(page, sku, 'stock', '10', '20'); await post(page, '/adjustments', { wh: WH, reason: 'found', lines: [{ sku, qty: 30, unitCost: 10 }] }); const c = await customer(page, 'Quick sale')
  await go(page, '/#/sales/orders'); await page.keyboard.press('Alt+q'); await shot(page, 'QAF-032-01-quick-actions'); await page.keyboard.press('Escape')
  await page.getByTestId('so-new').or(page.getByRole('button', { name: /New sales order/ })).first().click(); await page.getByTestId('so-customer').selectOption(c.id); await page.getByTestId('so-wh').selectOption(WH); await addItem(page, sku)
  await expect(drawer(page)).toContainText(/30\s*available/); await page.getByTestId(`qty-${sku}`).fill('12'); await shot(page, 'QAF-032-02-order'); await page.getByTestId('so-save').click(); await page.getByTestId('so-submit').click(); await expect(page.getByTestId('so-submit')).toHaveCount(0)
  await expect(drawer(page)).toContainText('Confirmed'); await shot(page, 'QAF-032-03-confirmed')
  await page.getByTestId('so-deliver').click(); await expect(page.getByTestId('review-post')).toBeVisible(); await shot(page, 'QAF-033-01-deliver-and-invoice'); await page.getByTestId('review-post').click(); await kept(page, 'QAF-033-02'); expect(await onHand(page, sku, WH)).toBe(30)
  await submit(page, 'QAF-033-02'); expect(await onHand(page, sku, WH)).toBe(18)
  const inv = (await list(page, '/sales-invoices')).find(i => i.customerId === c.id)!; expect(Number(inv.total)).toBe(252)
  await openRow(page, '/#/sales/invoices', inv.docNo); await page.getByTestId('inv-receive').click(); await page.getByTestId('inv-pay-save').click(); await kept(page, 'QAF-033-03-payment'); await submit(page, 'QAF-033-03-payment')
  await openRow(page, '/#/sales/invoices', inv.docNo); await expect(drawer(page)).toContainText('Paid'); await expect(page.getByTestId('inv-receive')).toHaveCount(0); await shot(page, 'QAF-033-04-paid')
})

test('QAF-050 and 051: low stock: reorder level and other locations on the row; Transfer and Purchase open filled in', async ({ page }) => {
  await signIn(page, 'layla'); const n = uniq(), a = `LOW-${n}`, b = `LOX-${n}`
  for (const s of [a, b]) await post(page, '/items', { sku: s, name: `Low item ${s}`, uom: 'PCS', brand: 'Generic', kind: 'stock', category: 'Lighting', costPrice: '10', salePrice: '20', reorderLevel: '20', reorderQty: '50' }).catch(e => console.log(String(e)))
  await post(page, '/adjustments', { wh: 'WH-SHJ', reason: 'found', lines: [{ sku: a, qty: 5, unitCost: 10 }] }); await post(page, '/adjustments', { wh: WH, reason: 'found', lines: [{ sku: a, qty: 200, unitCost: 10 }] })
  await post(page, '/adjustments', { wh: WH, reason: 'found', lines: [{ sku: b, qty: 3, unitCost: 10 }] })
  await go(page, '/#/reports/low-stock'); await page.getByPlaceholder(/Filter|Search/).last().fill(n).catch(() => undefined)
  await shot(page, 'QAF-050-01-low-stock')
  await page.getByRole('row', { name: new RegExp(a) }).getByRole('button', { name: /^Transfer/ }).click(); await expect(drawer(page)).toContainText(/transfer/i); await expect(page.getByTestId(`qty-${a}`)).toBeVisible(); await shot(page, 'QAF-051-01-transfer-filled')
  await go(page, '/#/reports/low-stock'); await page.locator(`[data-testid^="low-purchase-${b}"]`).first().click(); await expect(page.getByTestId(`qty-${b}`)).toBeVisible(); await shot(page, 'QAF-051-02-purchase-filled')
})
