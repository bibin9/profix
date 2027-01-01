import { summaryView } from './register-view.ts'
import { test, expect, type Locator, type Page } from '@playwright/test'
import { addItem } from './add-item'
import { forgetBranches } from './branch-memory'
import { get, post, ready, signIn, uniq, type Row } from './acceptance-helpers'

/* UAT sales review of 28 Dec: a status reads the same in the registers as on the document; an order says how it differs from
   its quotation and how much of it is invoiced; Save waits for what a document needs; advances are listed in the registers and
   named on the receipts list; amounts say whether VAT is in them. Desktop and phone, as the roles that do it. Screenshots to ACC_SHOTS. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ mode: 'serial', timeout: 180_000 })
const WH = 'WH-DXB-MAIN', n = uniq(), PART = `PART-${n}`, SERV = `SERV-${n}`, PHONE = { width: 390, height: 844 }, DESK = { width: 1440, height: 900 }
const SHOTS = process.env.ACC_SHOTS
let cust: Row, q: Row, so: Row, inv: Row, po: Row, draft: Row
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
/** Both sizes; nothing may be wider than the phone. */
const pic = async (page: Page, name: string, at?: string) => {
  const show = async () => { if (at) await page.getByTestId(at).first().scrollIntoViewIfNeeded() }
  await show(); await shot(page, `desktop-${name}`)
  await page.setViewportSize(PHONE); await page.waitForTimeout(250); await show()
  // what Save still needs is read on the phone too, not only on a wide screen
  if (name.includes('mr-save')) {
    // Save, Reset and Cancel stay on one line under the reason
    const top = async (l: Locator) => Math.round((await l.boundingBox())!.y), save = page.getByTestId('mr-save')
    expect(Math.abs(await top(save) - await top(save.locator('xpath=following::button[normalize-space()="Cancel"][1]')))).toBeLessThan(6)
  }
  if (name.startsWith('6-')) { if (name.includes('mr-save')) await page.getByTestId('save-missing').scrollIntoViewIfNeeded(); await expect(page.getByTestId('save-missing')).toBeInViewport() }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${name}: wider than the phone`).toBeLessThanOrEqual(0)
  await shot(page, `phone-${name}`); await page.setViewportSize(DESK)
}
const panel = async (page: Page, spec: object, at = 'sales/orders') => { await page.goto('about:blank'); await page.goto(`/?panel=${encodeURIComponent(JSON.stringify(spec))}#/${at}`); await ready(page); await expect(page.locator('.drawer-head').last()).toBeVisible() }
const screen = async (page: Page, at: string) => { await page.goto('about:blank'); await page.goto(`/#/${at}`); await ready(page) }
const inRegister = async (page: Page, side: string, type: string, no: string) => {
  await screen(page, `${side}/register/all`); await page.getByTestId(`reg-tab-${type}`).click(); if (await page.getByTestId('reg-summary').count()) await summaryView(page)
  const row = page.getByTestId('reg-table').getByRole('row', { name: new RegExp(no) }).first(); await expect(row).toBeVisible(); return row
}
test.beforeEach(() => forgetBranches())

test('set up: a quotation, its order with a price raised and a line added, part delivered and invoiced, an advance, a purchase order', async ({ page }) => {
  await signIn(page, 'layla')
  cust = await post(page, '/customers', { name: `Variance Trading ${n}`, phone: '+971501112233', city: 'Dubai', creditDays: 30, creditLimit: '50000' })
  await post(page, '/items', { brand: 'Generic', sku: PART, name: 'Bracket', uom: 'PCS', salePrice: '190', units: [{ uom: 'BOX', factor: 12 }] })
  await post(page, '/items', { brand: 'Generic', sku: SERV, name: 'Fitting', uom: 'PCS', kind: 'service', salePrice: '25' })
  await post(page, '/adjustments', { wh: WH, reason: 'found', lines: [{ sku: PART, qty: 20, unitCost: '100' }] })
  q = await post(page, '/quotations', { customerId: cust.id, branchId: 'BR-DXB', wh: WH, validDays: 14, lines: [{ sku: PART, qty: 10, unitPrice: '190' }] })
  so = await post(page, `/quotations/${q.id}/convert`, { lines: [{ sku: PART, qty: 10, unitPrice: '200' }, { sku: SERV, qty: 1, unitPrice: '25' }] })
  if (so.status === 'draft') await post(page, `/sales-orders/${so.id}/confirm`)
  draft = await post(page, '/quotations', { customerId: cust.id, branchId: 'BR-DXB', wh: WH, validDays: 14, lines: [{ sku: PART, qty: 2, unitPrice: '190' }] })
  await post(page, '/customer-advances', { partyId: cust.id, amount: '100', bankAccount: '1110', branchId: 'BR-DXB', ref: `DEP-${n}` })
  po = await post(page, '/purchase-orders', { supplierId: 's2', wh: WH, lines: [{ sku: PART, qty: 10, unitPrice: '100' }] })
  if (po.status === 'draft') await post(page, `/purchase-orders/${po.id}/confirm`)
})

test('a sales order reads Pending delivery on its panel, its list and the Sales Register; the filter, print words and totals follow', async ({ page }) => {
  await signIn(page, 'aisha')
  await panel(page, { kind: 'so', id: so.id })
  await expect(page.getByTestId('so-status')).toHaveText(/pending delivery/i)
  const row = await inRegister(page, 'sales', 'sales_order', so.docNo)
  await expect(row).toContainText(/pending delivery/i); await expect(row).not.toContainText(/confirmed/i)
  await expect(page.getByTestId('reg-table')).toContainText('Net (before VAT)'); await expect(page.getByTestId('reg-table')).toContainText('Total incl. VAT')
  await pic(page, '1-sales-register-status')
  const pick = page.getByTestId('reg-status'); await expect(pick.locator('option', { hasText: /^confirmed$/i })).toHaveCount(0)
  await pick.selectOption({ label: await pick.locator('option', { hasText: /pending delivery/i }).innerText() })
  const badges = page.getByTestId('reg-table').locator('tbody tr').filter({ hasText: /SO-/ })
  await expect(badges.first()).toBeVisible()
  for (const t of await badges.allInnerTexts()) expect(t).toMatch(/pending delivery/i)
  await expect(page.getByTestId('reg-table')).toContainText(so.docNo)
  // a sales person has no advances screen, so no advances here either
  await expect(page.getByTestId('reg-tab-customer_deposit')).toHaveCount(0)
})

test('the purchase order reads the same in the Purchase Register, and says how much is billed', async ({ page }) => {
  await signIn(page, 'layla')
  await panel(page, { kind: 'po', id: po.id }, 'procurement/orders')
  const word = (await page.locator('.drawer-head .badge').first().innerText()).trim()
  await expect(page.getByTestId('po-billed-pct')).toHaveText('0%'); await expect(page.getByTestId('po-left-to-bill')).toContainText('1,000.00')
  await pic(page, '2-purchase-order-billed', 'po-billed-pct')
  await expect(await inRegister(page, 'procurement', 'purchase_order', po.docNo)).toContainText(word)
  await pic(page, '2-purchase-register')
})

test('an order from a quotation names each difference, before the save and after', async ({ page }) => {
  await signIn(page, 'aisha')
  await panel(page, { kind: 'so', id: so.id })
  const note = page.getByTestId('so-variance')
  await expect(note).toContainText(q.docNo)
  await expect(page.getByTestId(`so-variance-${PART}-price`)).toContainText(/190\.00.*200\.00/); await expect(page.getByTestId(`so-variance-${SERV}-added`)).toBeVisible()
  await expect(page.getByTestId('so-variance-total')).toContainText(/1,900\.00.*2,025\.00.*125\.00/)
  await expect(page.locator('.drawer').last()).toContainText('From quotation')
  await pic(page, '3-order-differs-from-quotation')
  // on the form: nothing while it is as quoted, then the change as it is typed
  await panel(page, { kind: 'quote', id: draft.id }, 'sales/quotations')
  if (await page.getByTestId('quote-submit').count()) await page.getByTestId('quote-submit').click()
  await page.getByRole('button', { name: 'Make sales order' }).first().click()
  const go = page.getByRole('button', { name: 'Continue' }); if (await go.isVisible({ timeout: 3000 }).catch(() => false)) await go.click()
  await expect(page.getByTestId('so-from-quote')).toBeVisible(); await expect(note).toHaveCount(0)
  await page.getByTestId(`amt-${PART}`).fill('205'); await expect(page.getByTestId(`so-variance-${PART}-price`)).toContainText(/190\.00.*205\.00/)
  await addItem(page, SERV); await expect(page.getByTestId(`so-variance-${SERV}-added`)).toBeVisible()
  await pic(page, '3-order-form-differs')
})

test('a part delivery and its invoice move the invoiced share and what is left; the invoice reads the same status in the register', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, `/sales-orders/${so.id}/deliver`, { lines: [{ lineNo: 1, qty: 4 }] })
  inv = await post(page, `/sales-orders/${so.id}/invoice`)
  await post(page, `/sales-invoices/${inv.id}/apply-advance`, { amount: '100', date: new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10) })
  const flow = (await get(page, `/sales-orders/${so.id}`)) as Row
  await panel(page, { kind: 'so', id: so.id })
  const pct = Number((await page.getByTestId('so-invoiced-pct').innerText()).replace('%', ''))
  const left = Number((await page.getByTestId('so-left-to-invoice').innerText()).replace(/[^\d.]/g, ''))
  const net = Number(inv.subtotal ?? (Number(inv.total) - Number(inv.vat)))
  expect(left, JSON.stringify(flow).slice(0, 300)).toBeCloseTo(2025 - net, 2); expect(pct).toBe(Math.round(net / 2025 * 100))
  await pic(page, '4-order-invoiced-share', 'so-invoiced-pct')
  await panel(page, { kind: 'invoice', id: inv.id }, 'sales/invoices')
  const word = (await page.locator('.drawer-head .badge').first().innerText()).trim()
  await expect(page.getByTestId('inv-variance')).toHaveCount(0)
  await expect(await inRegister(page, 'sales', 'sales_invoice', inv.docNo)).toContainText(word)
})

test('Finance finds the advance in the Sales Register and is told of it on Customer Receipts', async ({ page }) => {
  await signIn(page, 'arjun')
  const row = await inRegister(page, 'sales', 'customer_deposit', `DEP-${n}`)
  await expect(row).toContainText('100.00'); await expect(row).toContainText(/^(?!.*partly).*allocated/is)
  await pic(page, '5-register-advances')
  await row.getByTestId('reg-doc-link').first().click()
  await expect(page.locator('.drawer').last()).toContainText(cust.name)
  await screen(page, 'finance/receipts')
  await expect(page.getByTestId('payments-advances')).toContainText(/Customer Advances/)
  await pic(page, '5-receipts-advances-note')
  await page.getByTestId('payments-advances-open').click(); await expect(page).toHaveURL(/customer-advances/)
})

test('Save waits on an empty document and says what is missing: quotation, enquiry, material request, purchase order, journal', async ({ page }) => {
  await signIn(page, 'layla')
  const check = async (kind: string, at: string, save: string, first: RegExp, fill?: () => Promise<void>, after?: RegExp) => {
    await screen(page, at)
    await page.getByRole('button', { name: kind, exact: true }).first().click()
    const b = page.getByTestId(save), why = page.getByTestId('save-missing')
    await expect(b).toBeDisabled(); await expect(why).toHaveText(first)
    await pic(page, `6-save-waits-${save}`)
    if (fill) { await fill(); if (after) { await expect(why).toHaveText(after); await expect(b).toBeDisabled() } }
  }
  await check('New quotation', 'sales/quotations', 'qn-save', /Add a customer and an item line to save\./)
  const cus = page.getByTestId('qn-customer'); await cus.selectOption(cust.id).catch(async () => { await page.locator('select[data-testid=qn-customer]').evaluate((e, v) => { (e as HTMLSelectElement).value = v; e.dispatchEvent(new Event('change', { bubbles: true })) }, cust.id) })
  await expect(page.getByTestId('save-missing')).toHaveText('Add an item line to save.')
  await addItem(page, PART); await expect(page.getByTestId('save-missing')).toHaveCount(0); await expect(page.getByTestId('qn-save')).toBeEnabled()
  // a line cleared to nothing holds it again
  await page.getByTestId(`qty-${PART}`).fill('0'); await expect(page.getByTestId('qn-save')).toBeDisabled()
  await check('New enquiry', 'sales/enquiries', 'enq-save', /Add a customer and what they need to save\./)
  await check('New material request', 'procurement/requests', 'mr-save', /Add an item line to save\./)
  await check('New purchase order', 'procurement/orders', 'po-issue', /Add a supplier and an item line to save\./)
  await check('New journal entry', 'finance/journal', 'jv-save', /Add an amount to save\./)
})

test('returns wait for a quantity', async ({ page }) => {
  await signIn(page, 'layla')
  await panel(page, { kind: 'invoice', id: inv.id }, 'sales/invoices')
  await page.getByRole('button', { name: 'Return goods' }).first().click()
  await expect(page.getByTestId('srn-save')).toBeDisabled(); await expect(page.getByTestId('save-missing')).toHaveText('Add a quantity to return to save.')
  await pic(page, '6-save-waits-return')
  await page.getByTestId(`srn-qty-${PART}`).fill('1'); await expect(page.getByTestId('srn-save')).toBeEnabled(); await expect(page.getByTestId('save-missing')).toHaveCount(0)
})

test('in Arabic the notes, the item page and the registers have no English left', async ({ page }) => {
  await signIn(page, 'layla'); await page.getByTestId('lang-toggle').click()
  await panel(page, { kind: 'so', id: so.id })
  await expect(page.getByTestId('so-variance')).toContainText('يختلف هذا الأمر'); await pic(page, '7-arabic-order')
  await panel(page, { kind: 'item', sku: PART }, 'inventory/items')
  const head = await page.getByTestId('item-head').innerText(); expect(head.replace(/AED|PCS|BOX/g, '')).not.toMatch(/[A-Za-z]{3,}/)
  await pic(page, '7-arabic-item')
  await screen(page, 'procurement/register'); await summaryView(page); await expect(page.getByTestId('reg-table')).toBeVisible()
  expect((await page.getByTestId('reg-table').locator('thead').innerText()).replace(/GRN|PO|VAT/g, '')).not.toMatch(/[A-Za-z]{3,}/)
  await pic(page, '7-arabic-register')
})
