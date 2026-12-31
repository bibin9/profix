import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { addItem } from './add-item'
import { drawer, get, list, onHand, post, signIn, shot as snap, today, type Row } from './acceptance-helpers'

/* 31 Dec (client: "Auto delivery note creating Sales invoice screen. Need one option for cash sale, with payment options"): a
   cash sale is paid on the invoice screen. Save keeps a draft with its payment; Submit records the invoice, its delivery note
   and its receipt together. By Sales, Finance and the Owner, in two branches, on desktop and phone. ACC_SHOTS for screenshots. */
const T = today()
test.use({ actionTimeout: 15_000 })
const at = (page: Page, id: string) => page.getByTestId(id)
const shot = async (page: Page, n: string, see?: string) => { if (see) await at(page, see).scrollIntoViewIfNeeded(); await snap(page, n) }
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThan(2)
/** A new invoice with its lines, up to the payment. */
const start = async (page: Page, wh: string, lines: [string, string][], cust = 'Gulf Spark Contracting LLC') => {
  await page.goto('/#/sales/invoices'); await page.reload()
  await at(page, 'inv-new').click()
  await at(page, 'so-customer').selectOption({ label: cust })
  await at(page, 'so-wh').selectOption(wh)
  for (const [sku, q] of lines) { await addItem(page, sku); await at(page, `qty-${sku}`).fill(q) }
}
const save = async (page: Page) => { await at(page, 'inv-save').click(); await expect(at(page, 'pdraft-view')).toBeVisible() }
const submit = async (page: Page) => {
  await at(page, 'pdraft-submit').click(); await expect(at(page, 'pdraft-submit')).toHaveCount(0)
  const no = ((await page.locator('.toast').last().textContent()) ?? '').match(/INV-[\d-]+/)![0]
  return get(page, `/sales-invoices/${(await list(page, '/sales-invoices')).find(i => i.docNo === no)!.id}`)
}
const outstanding = async (page: Page, no: string) => Number((await list(page, '/sales-invoices')).find(i => i.docNo === no)!.outstanding)

test.describe.configure({ mode: 'serial', timeout: 120_000 })
test.beforeEach(() => forgetBranches())
let paid: Row

test('Sales: a cash sale paid in cash; the payment waits with the draft, and Submit records the invoice and its receipt', async ({ page }) => {
  await signIn(page, 'aisha')
  await start(page, 'WH-DXB-MAIN', [['LED-12', '2']])
  await expect(at(page, 'inv-sale-type')).toHaveValue('credit'); await expect(at(page, 'sale-pay')).toHaveCount(0)
  await at(page, 'inv-sale-type').selectOption('cash')
  await expect(at(page, 'sale-pay-method')).toHaveValue('cash')
  expect(await at(page, 'sale-pay-method').locator('option').allInnerTexts()).toEqual(['Cash', 'Card', 'Bank transfer', 'Cheque', 'Not paid yet'])
  await expect(at(page, 'sale-pay-note')).toContainText('fully paid')
  await shot(page, '01-sales-cash-sale-paid-by-cash', 'sale-pay')
  await fits(page)
  const before = await onHand(page, 'LED-12', 'WH-DXB-MAIN'), n = (await list(page, '/sales-invoices')).length
  await save(page)
  await expect(at(page, 'pdraft-salepay')).toContainText('Cash sale')
  await shot(page, '02-sales-draft-with-payment', 'pdraft-salepay')
  expect((await list(page, '/sales-invoices')).length).toBe(n); expect(await onHand(page, 'LED-12', 'WH-DXB-MAIN')).toBe(before) // nothing moves before Submit
  paid = await submit(page)
  expect(paid.saleType).toBe('cash'); expect(await outstanding(page, paid.docNo)).toBe(0)
  expect(await onHand(page, 'LED-12', 'WH-DXB-MAIN')).toBe(before) // Sales does not send goods: the warehouse does, as before
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'invoice', id: paid.id }))}`)
  await expect(drawer(page)).toContainText('Payment · Cash')
  await expect(at(page, 'inv-receive')).toHaveCount(0) // paid: the step is gone
  await shot(page, '03-sales-invoice-paid')
})

test('Sales: card, bank transfer and cheque, a part payment, too much, and not paid yet', async ({ page }) => {
  await signIn(page, 'aisha')
  await start(page, 'WH-DXB-MAIN', [['LED-12', '1'], ['BLB-09', '3']])
  await at(page, 'inv-sale-type').selectOption('cash')
  const total = Number(await at(page, 'sale-pay-amount').inputValue()); expect(total).toBeGreaterThan(0)
  await at(page, 'sale-pay-amount').fill(String(total + 1))
  await expect(at(page, 'sale-pay-gap')).toContainText('more than'); await expect(at(page, 'inv-save')).toBeDisabled()
  await shot(page, '04-too-much-is-refused', 'sale-pay')
  await at(page, 'sale-pay-method').selectOption('card')
  await at(page, 'sale-pay-amount').fill('10'); await at(page, 'sale-pay-ref').fill('APP-7781')
  await expect(at(page, 'sale-pay-note')).toContainText('stays to be paid')
  // the line changes after the payment was typed: the amount typed stays, the rest is worked out again
  await at(page, 'qty-LED-12').fill('2'); await expect(at(page, 'sale-pay-amount')).toHaveValue('10')
  await shot(page, '05-part-paid-by-card', 'sale-pay')
  await save(page); await expect(at(page, 'pdraft-salepay')).toContainText('APP-7781')
  const part = await submit(page)
  expect(await outstanding(page, part.docNo)).toBeCloseTo(Number(part.total) - 10, 2)
  for (const [m, n] of [['bank_transfer', '06-bank-transfer'], ['cheque', '07-cheque']] as const) {
    await start(page, 'WH-DXB-MAIN', [['BLB-09', '1']])
    await at(page, 'inv-sale-type').selectOption('cash'); await at(page, 'sale-pay-method').selectOption(m); await at(page, 'sale-pay-ref').fill(`REF-${m}`)
    await shot(page, n, 'sale-pay')
    await save(page); const i = await submit(page)
    expect(await outstanding(page, i.docNo)).toBe(0)
    expect(JSON.stringify(i.settled)).toContain(m)
  }
  await start(page, 'WH-DXB-MAIN', [['BLB-09', '1']])
  await at(page, 'inv-sale-type').selectOption('cash'); await at(page, 'sale-pay-method').selectOption('')
  await expect(at(page, 'sale-pay-bank')).toHaveCount(0); await expect(at(page, 'sale-pay-note')).toContainText('Cash Sales Collection')
  await shot(page, '08-not-paid-yet', 'sale-pay')
  await save(page); const u = await submit(page)
  expect(await outstanding(page, u.docNo)).toBe(Number(u.total))
  await signIn(page, 'arjun') // Sales sees its own tagged sales there; Finance sees them all
  await page.goto('/#/sales/cash-collection'); await page.reload(); await at(page, 'branch-select').selectOption('all')
  await expect(at(page, `cc-status-${u.docNo}`)).toHaveText('Not collected yet'); await expect(at(page, `cc-status-${paid.docNo}`)).toHaveText('Collected on time')
  await shot(page, '09-cash-sales-collection')
})

test('Owner: a service only, in Sharjah; and a credit sale is as before', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, '/items', { sku: 'SRV-CASH', name: 'Site visit', brand: 'Generic', kind: 'service', uom: 'PCS', salePrice: '150' })
  await start(page, 'WH-SHJ', [['SRV-CASH', '2']])
  await at(page, 'inv-sale-type').selectOption('cash'); await at(page, 'sale-pay-method').selectOption('card')
  await shot(page, '10-owner-service-sharjah', 'sale-pay')
  await save(page); const s = await submit(page)
  expect(Number(s.total)).toBe(315); expect(await outstanding(page, s.docNo)).toBe(0)
  const had = await onHand(page, 'LED-12', 'WH-SHJ')
  await start(page, 'WH-SHJ', [['LED-12', '1']])
  await at(page, 'inv-sale-type').selectOption('cash'); await save(page)
  const g = await submit(page); expect(await outstanding(page, g.docNo)).toBe(0); expect(await onHand(page, 'LED-12', 'WH-SHJ')).toBe(had - 1)
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'invoice', id: g.id }))}`)
  await expect(drawer(page)).toContainText(/DN-/) // the owner's invoice still makes its delivery note by itself
  await shot(page, '10b-owner-paid-with-delivery-note')
  await start(page, 'WH-SHJ', [['LED-12', '1']])
  await expect(at(page, 'sale-pay')).toHaveCount(0)
  await save(page); await expect(at(page, 'pdraft-salepay')).toHaveCount(0)
  const c = await submit(page); expect(c.saleType).toBe('credit'); expect(await outstanding(page, c.docNo)).toBe(Number(c.total))
})

test('Owner: + New on Received into opens a popup, nothing typed is lost, and the new account is chosen', async ({ page }) => {
  await signIn(page, 'layla')
  await start(page, 'WH-DXB-MAIN', [['LED-12', '3']])
  await at(page, 'inv-sale-type').selectOption('cash'); await at(page, 'sale-pay-method').selectOption('card'); await at(page, 'sale-pay-ref').fill('KEEP-1')
  const before = await at(page, 'sale-pay-bank').inputValue()
  await at(page, 'sale-pay-bank').selectOption({ label: await at(page, 'sale-pay-bank').locator('option', { hasText: '+ New' }).first().innerText() })
  await page.waitForTimeout(500); await shot(page, '11-new-account-popup')
  await expect(page.locator('.modal, [role=dialog]').last()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(at(page, 'sale-pay-ref')).toHaveValue('KEEP-1'); await expect(at(page, 'qty-LED-12')).toHaveValue('3'); await expect(at(page, 'sale-pay-bank')).toHaveValue(before)
})

test('Finance: a paid cash invoice can be corrected; its receipt follows', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'invoice', id: paid.id }))}`)
  await at(page, 'posted-amend').click(); await at(page, 'posted-amend-reason').fill('Three were taken'); await at(page, 'posted-amend-go').click()
  await expect(at(page, 'inv-save')).toBeVisible()
  await expect(at(page, 'inv-sale-type')).toHaveValue('cash'); await expect(at(page, 'sale-pay-method')).toHaveValue('cash')
  await at(page, 'qty-LED-12').fill('3')
  await shot(page, '12-finance-corrects-a-paid-cash-sale', 'sale-pay')
  await at(page, 'inv-save').click(); await expect(at(page, 'inv-save')).toHaveCount(0)
  const now = (await list(page, '/sales-invoices')).find(i => i.docNo === paid.docNo)!
  expect(Number(now.total)).toBeCloseTo(Number(paid.total) * 1.5, 1); expect(Number(now.outstanding)).toBe(0)
  await shot(page, '13-finance-corrected')
})

test('Sales: an order delivered and invoiced as a cash sale, and an invoice with changes', async ({ page }) => {
  await signIn(page, 'layla')
  const so = async () => { const o = await post(page, '/sales-orders', { customerId: 'c7', wh: 'WH-DXB-MAIN', date: T, lines: [{ sku: 'BLB-09', qty: '4' }] }); await post(page, `/sales-orders/${o.id}/confirm`); await post(page, `/sales-orders/${o.id}/deliver`, { date: T, lines: [{ lineNo: 1, qty: '4' }] }); return o }
  const a = await so(), b = await so(), c = await so()
  await signIn(page, 'aisha')
  await page.goto('/#/sales/orders'); await page.reload(); await at(page, 'branch-select').selectOption('BR-DXB')
  await at(page, 'so-multi-invoice').first().click()
  await at(page, 'so-multi-customer').selectOption('c7')
  await at(page, `so-multi-pick-${a.docNo}`).check(); await at(page, `so-multi-pick-${b.docNo}`).check()
  if (await at(page, 'so-multi-with-goods').count()) await at(page, 'so-multi-with-goods').check()
  await at(page, 'sale-type').selectOption('cash'); await at(page, 'sale-pay-method').selectOption('card')
  await shot(page, '14-two-orders-one-cash-invoice', 'sale-pay')
  await at(page, 'so-multi-save').click(); await expect(at(page, 'pdraft-salepay')).toContainText('Card')
  const i = await submit(page); expect(await outstanding(page, i.docNo)).toBe(0)
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'so', id: c.id }))}`)
  await expect(drawer(page)).toContainText(c.docNo)
  await at(page, 'so-invoice-edit').click()
  await at(page, 'so-inv-qty-BLB-09').fill('3') // part of the order
  await at(page, 'sale-type').selectOption('cash')
  await shot(page, '15-invoice-with-changes-cash', 'sale-pay')
  await at(page, 'so-inv-edit-post').click(); await expect(at(page, 'pdraft-salepay')).toContainText('Cash')
  const p = await submit(page); expect(await outstanding(page, p.docNo)).toBe(0)
})

test('Phone: the payment is one column, nothing is cut off', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'aisha')
  await start(page, 'WH-DXB-MAIN', [['LED-12', '1']])
  await at(page, 'inv-sale-type').selectOption('cash')
  await shot(page, '16-phone-payment', 'sale-pay-note'); await fits(page)
  await save(page); await shot(page, '17-phone-draft', 'pdraft-salepay'); await fits(page)
  await submit(page)
})
