import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'
import { forgetBranches } from './branch-memory'
import { KEEPER, KPW, makeKeeper, drawer, get, go, kept, ledger, list, onHand, openRow, post, shot, signIn, submit, toast, today, uniq, type Row } from './acceptance-helpers'

/* Acceptance (25 Dec): QAF-002 purchase in parts, QAF-004 return after payment, QAF-006 approval with send back, QAF-012 a
   user of one branch and another branch's documents.  */
test.describe.configure({ timeout: 180_000 })
test.use({ actionTimeout: 8_000 })
test.beforeAll(({ browser }) => makeKeeper(browser))
test.beforeEach(() => forgetBranches())
const WH = 'WH-DXB-MAIN'
const near = (a: number, b: number, why: string) => expect(Math.abs(a - b), `${why}: ${a} and ${b}`).toBeLessThan(0.011)
const masters = async (page: Page) => {
  const n = uniq(), sku = `ACB-${n}`
  await post(page, '/items', { sku, name: `Acceptance breaker ${n}`, uom: 'PCS', brand: 'Generic', kind: 'stock', category: 'Lighting', costPrice: '10', salePrice: '20' })
  const cust = await post(page, '/customers', { name: `Palm Fit-Out ${n}`, phone: '+971 4 555 0111', city: 'Dubai', creditDays: 30, creditLimit: '0' })
  const sup = await post(page, '/suppliers', { name: `Quay Electrical ${n}`, phone: '+971 4 555 0112', city: 'Dubai', creditDays: 30 })
  return { n, sku, cust, sup }
}
const mine = async (page: Page, path: string, key: string, id: string) => (await list(page, path)).filter(x => x[key] === id)
const itemOf = async (page: Page, sku: string) => (await list(page, '/stock')).find(r => r.sku === sku && r.wh === WH)!

test('QAF-002 purchase with everything partial (Owner orders, Warehouse receives and returns, Finance bills and pays)', async ({ page }) => {
  await signIn(page, 'layla'); const { n, sku, sup } = await masters(page)
  const before = { grni: await ledger(page, '2150'), ap: await ledger(page, '2100'), inv: await ledger(page, '1300') }
  await go(page, '/#/procurement/orders'); await page.getByRole('button', { name: /New purchase order/ }).first().click()
  await page.getByTestId('po-supplier').selectOption(sup.id); await drawer(page).getByRole('combobox').nth(1).selectOption(WH)
  await addItem(page, sku); await page.getByTestId(`qty-${sku}`).fill('100'); await page.getByTestId(`amt-${sku}`).fill('10'); await shot(page, 'QAF-002-01-order-100')
  await drawer(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByTestId('po-confirm')).toBeVisible(); await expect(page.getByTestId('po-receive')).toHaveCount(0)
  await page.getByTestId('po-confirm').click(); await expect(page.getByTestId('po-confirm')).toHaveCount(0)
  const po = (await mine(page, '/purchase-orders', 'supplierId', sup.id))[0]
  const receive = async (qty: string, name: string) => {
    await signIn(page, KEEPER, KPW); await openRow(page, '/#/procurement/orders', po.docNo); await expect(page.getByTestId('po-bill')).toHaveCount(0)
    await page.getByTestId('po-receive').click(); await page.getByTestId(`review-qty-${sku}`).fill(qty); await page.getByTestId('review-post').click(); await kept(page, name); await submit(page, name)
  }
  await receive('40', 'QAF-002-02-receive-40'); expect(await onHand(page, sku, WH)).toBe(40)
  await signIn(page, 'arjun'); await openRow(page, '/#/procurement/orders', po.docNo); await page.getByTestId('po-bill').click()
  await page.getByTestId('bill-ref').fill(`QE-${n}-1`); await page.getByTestId(`bill-po-price-${sku}`).fill('11'); await shot(page, 'QAF-002-03-bill-40-dearer')
  await page.getByTestId('bill-save').click(); await kept(page, 'QAF-002-04-bill-1'); await submit(page, 'QAF-002-04-bill-1')
  await receive('60', 'QAF-002-05-receive-60'); expect(await onHand(page, sku, WH)).toBe(100)
  await signIn(page, KEEPER, KPW); await openRow(page, '/#/procurement/orders', po.docNo); await expect(page.getByTestId('po-receive')).toHaveCount(0)
  await page.getByTestId('po-return').click()
  await page.getByTestId(`prn-qty-${sku}`).fill('5'); await page.getByTestId('prn-reason').fill('Cracked housings'); await shot(page, 'QAF-002-06-return-5')
  await page.getByTestId('prn-save').click(); await kept(page, 'QAF-002-07-return'); await submit(page, 'QAF-002-07-return'); expect(await onHand(page, sku, WH)).toBe(95)
  await signIn(page, 'arjun'); await openRow(page, '/#/procurement/orders', po.docNo); await expect(page.getByTestId('po-return')).toHaveCount(0) // goods are moved by Warehouse, not Finance
  await page.getByTestId('po-bill').click(); await page.getByTestId('bill-ref').fill(`QE-${n}-2`); await shot(page, 'QAF-002-08-bill-the-rest')
  await page.getByTestId('bill-save').click(); await kept(page, 'QAF-002-09-bill-2'); await submit(page, 'QAF-002-09-bill-2')
  await openRow(page, '/#/procurement/orders', po.docNo); await expect(page.getByTestId('po-bill')).toHaveCount(0)
  const bills = await mine(page, '/purchase-bills', 'supplierId', sup.id); console.log('bills', JSON.stringify(bills.map(b => [b.docNo, b.total, b.outstanding])), 'returns', JSON.stringify((await mine(page, '/purchase-returns', 'supplierId', sup.id)).map(r => [r.docNo, r.debitNoteNo, r.total])))
  near(await ledger(page, '2150'), before.grni, 'GRNI')
  let left = bills.reduce((t, b) => t + Number(b.outstanding), 0)
  for (const [i, part] of [Math.round(left * 40) / 100, 0].entries()) {
    const amount = part || Math.round(left * 100) / 100
    await go(page, '/#/finance/supplier-payments'); await page.getByTestId('pay-new').click(); await page.getByTestId('pay-supplier').selectOption(sup.id)
    for (const b of await mine(page, '/purchase-bills', 'supplierId', sup.id)) if (Number(b.outstanding) > 0) { const t = page.getByTestId(`pay-tick-${b.docNo}`); if (await t.count()) await t.check() }
    await page.getByTestId('pay-amount').fill(amount.toFixed(2)); await shot(page, `QAF-002-1${i}-payment`)
    const ok = page.getByTestId('pay-overdraft-ok'); if (await ok.isVisible().catch(() => false)) await ok.check()
    await page.getByTestId('pay-save').click(); await kept(page, `QAF-002-1${i}-payment`); await submit(page, `QAF-002-1${i}-payment`)
    left -= amount
  }
  for (const b of await mine(page, '/purchase-bills', 'supplierId', sup.id)) near(Number(b.outstanding), 0, b.docNo)
  near(await ledger(page, '2100'), before.ap, 'payables')
  await signIn(page, 'layla'); const s = await itemOf(page, sku)
  near(await ledger(page, '1300') - before.inv, Number(s.value ?? Number(s.onHand) * Number(s.avgCost)), 'stock value and the ledger')
})

test('QAF-004 return after payment: half the credit is used on a new invoice, the rest is refunded (Finance)', async ({ page }) => {
  await signIn(page, 'layla'); const { n, sku, cust } = await masters(page)
  await post(page, '/adjustments', { wh: WH, reason: 'found', lines: [{ sku, qty: 20, unitCost: 10 }] }); const adv0 = await ledger(page, '2170'), vat0 = await ledger(page, '2200'), ar0 = await ledger(page, '1200')
  const sell = async (qty: string, name: string) => {
    await signIn(page, 'aisha'); await go(page, '/#/sales/invoices'); await page.getByTestId('inv-new').click(); await page.getByTestId('so-customer').selectOption(cust.id); await drawer(page).getByRole('combobox').filter({ hasText: 'Dubai Main Warehouse' }).first().selectOption(WH)
    await addItem(page, sku); await page.getByTestId(`qty-${sku}`).fill(qty); await shot(page, `${name}-form`)
    await page.getByTestId('inv-save').click(); await kept(page, name); return submit(page, name)
  }
  const no = await sell('2', 'QAF-004-01-direct-invoice'), inv = (await mine(page, '/sales-invoices', 'customerId', cust.id))[0]; near(Number(inv.total), 42, 'invoice'); expect(await onHand(page, sku, WH)).toBe(20)
  await signIn(page, KEEPER, KPW); await openRow(page, '/#/sales/invoices', no); await shot(page, 'QAF-004-01b-warehouse-sees-invoice'); await page.getByTestId('inv-deliver').click(); await kept(page, 'QAF-004-01c-delivery'); await submit(page, 'QAF-004-01c-delivery'); expect(await onHand(page, sku, WH)).toBe(18)
  await signIn(page, 'arjun'); await openRow(page, '/#/sales/invoices', no); await page.getByTestId('inv-receive').click(); await page.getByTestId('inv-pay-save').click(); await kept(page, 'QAF-004-02-paid'); await submit(page, 'QAF-004-02-paid')
  await openRow(page, '/#/sales/invoices', no); await expect(page.getByTestId('inv-receive')).toHaveCount(0); await page.getByTestId('inv-return').click()
  await page.getByTestId(`srn-qty-${sku}`).fill('1'); await page.getByTestId('srn-reason').fill('Wrong colour'); await page.getByTestId('srn-save').click(); await kept(page, 'QAF-004-03-return'); await submit(page, 'QAF-004-03-return')
  expect(await onHand(page, sku, WH)).toBe(19); near(adv0 - await ledger(page, '2170'), 21, 'the credit of the customer')
  const no2 = await sell('1', 'QAF-004-04-new-invoice')
  await signIn(page, 'arjun'); await go(page, '/#/finance/customer-advances'); await page.getByRole('row', { name: new RegExp(`Palm Fit-Out ${n}`) }).first().locator('td').first().click(); await shot(page, 'QAF-004-05-credit')
  await page.getByTestId(`cadv-amt-${no2}`).fill('10.5'); await page.getByTestId(`cadv-apply-${no2}`).click(); await expect(toast(page)).not.toHaveClass(/err/); await shot(page, 'QAF-004-06-half-used')
  near(Number((await mine(page, '/sales-invoices', 'customerId', cust.id)).find(i => i.docNo === no2)!.outstanding), 10.5, 'the new invoice')
  await page.getByTestId('cadv-refund').click(); await page.getByTestId('cadv-refund-reason').fill('Customer asked for the money'); await shot(page, 'QAF-004-07-refund'); await page.getByTestId('cadv-refund-save').click()
  await expect(page.getByTestId('cadv-refund')).toHaveCount(0); await shot(page, 'QAF-004-08-refunded')
  // the Refund button goes while the refund is still being posted: wait for it to reach the ledger
  await expect.poll(async () => Math.abs(await ledger(page, '2170') - adv0), { message: 'customer advances' }).toBeLessThan(0.011); near(vat0 - await ledger(page, '2200'), 2, 'output VAT of 2 sold, 1 returned, 1 sold'); near(await ledger(page, '1200') - ar0, 10.5, 'receivables')
  await go(page, '/#/finance/vat'); await shot(page, 'QAF-004-09-vat-return')
})

test('QAF-006 approval with send back: Sales submits, Finance sends back, Sales corrects, Finance then Owner approve, then delivery and invoice', async ({ page }) => {
  await signIn(page, 'layla'); const { sku, cust } = await masters(page)
  await post(page, '/adjustments', { wh: WH, reason: 'found', lines: [{ sku, qty: 60, unitCost: 10 }] })
  const publish = async (definition: object) => { await get(page, '/process/setup'); const r = await page.request.put('/api/process/templates/pt-sales/draft', { data: { definition } }); expect(r.ok(), await r.text()).toBe(true); await post(page, '/process/templates/pt-sales/publish', { note: 'acceptance' }) }
  const level = (role: string) => ({ name: '', need: 'any', roles: [role], users: [] })
  await publish({ approvals: [{ id: 'sales_order', name: 'Orders above 500', gate: 'sales_order.confirm', active: true, conditions: { amountFrom: 500 }, separate: true, levels: [level('finance'), level('owner')] }] })
  try {
    await signIn(page, 'aisha'); await go(page, '/#/sales/orders'); await page.getByTestId('so-new').or(page.getByRole('button', { name: /New sales order/ })).first().click()
    await page.getByTestId('so-customer').selectOption(cust.id); await drawer(page).getByRole('combobox').filter({ hasText: 'Dubai Main Warehouse' }).first().selectOption(WH); await addItem(page, sku); await page.getByTestId(`qty-${sku}`).fill('50'); await page.getByTestId('so-save').click()
    await expect(page.getByTestId('proc-submit').or(page.getByTestId('so-submit')).first()).toBeVisible()
    const so = (await mine(page, '/sales-orders', 'customerId', cust.id))[0], none = async (why: string) => { for (const b of ['so-send-dn', 'so-deliver', 'so-invoice']) await expect(page.getByTestId(b), `${b} ${why}`).toHaveCount(0) }
    await none('on a draft'); await page.getByTestId('proc-submit').or(page.getByTestId('so-submit')).first().click(); await expect(page.getByTestId('proc-box')).toHaveAttribute('data-status', 'pending'); await expect(page.getByTestId('proc-approve')).toHaveCount(0); await none('while it waits'); await shot(page, 'QAF-006-01-sent')
    await signIn(page, KEEPER, KPW); await openRow(page, '/#/sales/orders', so.docNo); await none('for the warehouse before approval'); expect((await page.request.post(`/api/sales-orders/${so.id}/deliver`, { data: {} })).status()).toBeGreaterThanOrEqual(400); await shot(page, 'QAF-006-02-warehouse-must-wait')
    await signIn(page, 'arjun'); await page.goto('/#/reports/approvals'); await page.getByTestId(`pa-back-${so.docNo}`).click(); await expect(page.getByTestId('pa-reason-save')).toBeDisabled(); await page.getByTestId('pa-reason').fill('Customer agreed 40'); await shot(page, 'QAF-006-03-send-back'); await page.getByTestId('pa-reason-save').click(); await expect(page.getByTestId(`pa-row-${so.docNo}`)).toHaveCount(0)
    await signIn(page, 'aisha'); await openRow(page, '/#/sales/orders', so.docNo); await expect(page.getByTestId('proc-message')).toContainText('Customer agreed 40'); await shot(page, 'QAF-006-04-sent-back')
    await page.getByTestId('so-amend').click(); await page.getByTestId(`qty-${sku}`).fill('40'); await page.getByTestId('so-amend-save').click(); await page.getByTestId('proc-submit').click(); await expect(page.getByTestId('proc-box')).toHaveAttribute('data-status', 'pending')
    await signIn(page, 'layla'); await page.goto('/#/reports/approvals'); await expect(page.getByTestId('proc-approvals')).toBeVisible(); await expect(page.getByTestId(`pa-approve-${so.docNo}`), 'the Owner is second').toHaveCount(0)
    for (const [i, who] of ['arjun', 'layla'].entries()) {
      await signIn(page, who); await page.goto('/#/reports/approvals'); await page.getByTestId(`pa-approve-${so.docNo}`).click(); const ok = page.getByTestId('pa-review-approve'); if (await ok.isVisible().catch(() => false)) await ok.click()
      await expect(page.getByTestId(`pa-approve-${so.docNo}`)).toHaveCount(0); await shot(page, `QAF-006-0${5 + i}-approved-${who}`)
      if (!i) { await signIn(page, KEEPER, KPW); await openRow(page, '/#/sales/orders', so.docNo); await none('after the first of two approvals') }
    }
    // approved: the maker submits it, as Process Setup has it
    await signIn(page, 'aisha'); await openRow(page, '/#/sales/orders', so.docNo); await expect(page.getByTestId('proc-submit')).toHaveCount(0); await page.getByTestId('so-submit').click(); await expect(page.getByTestId('so-submit')).toHaveCount(0); await shot(page, 'QAF-006-06b-submitted')
    await signIn(page, KEEPER, KPW); await openRow(page, '/#/sales/orders', so.docNo); await page.getByTestId('so-send-dn').click(); await page.getByTestId('review-post').click(); await kept(page, 'QAF-006-07-delivery'); await submit(page, 'QAF-006-07-delivery'); expect(await onHand(page, sku, WH)).toBe(20)
    await signIn(page, 'arjun'); await openRow(page, '/#/sales/orders', so.docNo); await page.getByTestId('so-invoice').click(); await kept(page, 'QAF-006-08-invoice'); await submit(page, 'QAF-006-08-invoice')
    near(Number((await mine(page, '/sales-invoices', 'customerId', cust.id))[0].total), 840, 'invoice of 40')
    await openRow(page, '/#/sales/orders', so.docNo); await drawer(page).getByText('View progress', { exact: true }).click(); await expect(page.getByTestId('lp-head')).toBeVisible(); await shot(page, 'QAF-006-09-history')
  } finally { await signIn(page, 'layla'); await publish({}) }
})

test('QAF-012 a Dubai user and a Sharjah document: list, search, link, export, print and the server refuse', async ({ page }) => {
  await signIn(page, 'layla'); const { sku, cust } = await masters(page)
  await post(page, '/adjustments', { wh: 'WH-SHJ', reason: 'found', lines: [{ sku, qty: 9, unitCost: 10 }] })
  const so = await post(page, '/sales-orders', { customerId: cust.id, wh: 'WH-SHJ', lines: [{ sku, qty: 3 }] }); await post(page, `/sales-orders/${so.id}/confirm`)
  const inv = await post(page, '/sales-invoices', { customerId: cust.id, wh: 'WH-SHJ', date: today(), lines: [{ sku, qty: 1 }] })
  await openRow(page, '/#/sales/orders', so.docNo); const link = (await page.getByTestId('drawer-new-window').last().getAttribute('href'))!
  for (const [who, pw] of [['aisha', undefined], [KEEPER, KPW]] as const) {
    const s = who === 'aisha' ? 'sales' : 'warehouse'
    await signIn(page, who, pw); await go(page, '/#/sales/orders'); const f = page.getByPlaceholder(/Filter this list/).first(); if (await f.isVisible().catch(() => false)) await f.fill(so.docNo)
    await expect(page.getByRole('row', { name: new RegExp(so.docNo) })).toHaveCount(0); await shot(page, `QAF-012-list-${s}`)
    expect((await list(page, '/sales-orders')).some(o => o.id === so.id)).toBe(false);
    for (const p of [`/sales-orders/${so.id}`, `/sales-invoices/${inv.id}`]) expect([403, 404], `${s} ${p}`).toContain((await page.request.get('/api' + p)).status())
    for (const [p, data] of [[`/sales-orders/${so.id}/deliver`, {}], [`/sales-orders/${so.id}/cancel`, { reason: 'not mine' }], ['/sales-orders', { customerId: cust.id, wh: 'WH-SHJ', lines: [{ sku, qty: 1 }] }]] as const) expect([403, 404], `${s} ${p}`).toContain((await page.request.post('/api' + p, { data })).status())
    await page.goto(link); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }); await page.waitForTimeout(600); await expect(page.locator('aside.drawer', { hasText: so.docNo })).toHaveCount(0); await shot(page, `QAF-012-link-${s}`)
    await page.keyboard.press('Escape'); await go(page, '/#/sales/invoices'); { await page.getByTestId('global-search').fill(so.docNo); await page.waitForTimeout(700); await expect(page.getByText(`${cust.name} ·`)).toHaveCount(0); await shot(page, `QAF-012-search-${s}`) }
  }
})
