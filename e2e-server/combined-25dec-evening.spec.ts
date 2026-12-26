import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { KEEPER, KPW, drawer, get, go, list, makeKeeper, onHand, openRow, post, shot, signIn, submit, toast, uniq, type Row } from './acceptance-helpers'

/* Combined regression of the 25 Dec evening releases (PR 155 to 164), taken together. One sale in dollars from "+ New customer"
   to the receipt, one purchase from a back order to the payment, then every form that lists items and every profile page as
   each role. Each step is on the screen, by the role that takes it. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ mode: 'serial', timeout: 150_000 })
test.beforeEach(() => forgetBranches())
const n = uniq(), WH = 'WH-DXB-MAIN', NAME = `Marina Fitout ${n}`, SKU = `EV-${n}`, SVC = `ES-${n}`, NAMEI = `Track light ${n}`, OWN = 'Track light, black, for the show flat'
const today = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
let so: Row, cust: Row, sup: Row, po: Row
const order = (page: Page) => get(page, `/sales-orders/${so.id}`)

test.beforeAll(async ({ browser }) => {
  await makeKeeper(browser)
  const page = await browser.newPage(); await signIn(page, 'layla')
  await page.request.put('/api/fx-rates', { data: { currency: 'USD', date: today, rate: '3.6725' } })
  await post(page, '/items', { sku: SKU, name: NAMEI, brand: 'Osram', description: 'Track light 20W', uom: 'PCS', salePrice: '100', stdCost: '40' })
  await post(page, '/items', { sku: SVC, name: `Aiming ${n}`, brand: 'Own', description: 'Aiming on site', uom: 'PCS', kind: 'service', salePrice: '50' })
  await post(page, '/adjustments', { wh: WH, reason: 'found', lines: [{ sku: SKU, qty: 6, unitCost: '40' }] })
  sup = await post(page, '/suppliers', { name: `Deira Lamps ${n}`, trn: `1${n.padStart(9, '7').slice(-9)}20003`, city: 'Dubai', state: 'Dubai', country: 'AE', vatStatus: 'registered', tradeLicenceExpiry: '2099-06-30', vatTreatment: 'standard', address: 'Deira 5', phone: '+971501112244', creditDays: 30 })
  await page.close()
})

test('Sales: "+ New customer" on an order asks for every printed detail, keeps the order and is picked; the draft is in USD', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, '/#/sales/orders')
  await page.getByRole('button', { name: /New (sales )?order/ }).first().click()
  await page.getByTestId('so-lpo').fill('LPO-EVE-1')
  await page.getByTestId('line-add-item').first().selectOption(SKU)
  await page.getByTestId(`desc-${SKU}`).fill(OWN)
  await page.getByTestId('so-customer').selectOption('__new__')
  const pop = page.locator('.drawer.drawer-quick').last()
  await pop.getByTestId('party-name').fill(NAME)
  await pop.getByTestId('party-save').click()
  await expect(pop).toBeVisible() // refused: details missing
  for (const f of ['party-contact', 'party-email', 'party-phone', 'party-trn', 'party-address', 'party-state', 'party-city']) await expect(pop.getByTestId(f), f).toBeVisible()
  await shot(page, 'EV-01-sales-new-customer-details-asked')
  await pop.getByTestId('party-contact').fill('Rana Aziz'); await pop.getByTestId('party-email').fill('rana@marina.example'); await pop.getByTestId('party-phone').fill('501112255')
  await pop.getByTestId('party-trn').fill(`1${n.padStart(9, '5').slice(-9)}30003`); await pop.getByTestId('party-licence-expiry').fill('2099-06-30'); await pop.getByTestId('party-address').fill('Marina Walk 3'); await pop.getByTestId('party-state').selectOption('Dubai')
  await pop.getByTestId('party-city').selectOption('Dubai')
  await pop.getByTestId('party-allowed-add').selectOption('USD') // without it only the billing currency goes (26 Dec)
  await pop.getByTestId('party-save').click(); await expect(pop).toHaveCount(0)
  await expect(page.getByTestId('so-customer').locator('option:checked')).toContainText(NAME)
  await expect(page.getByTestId('so-lpo')).toHaveValue('LPO-EVE-1'); await expect(page.getByTestId(`desc-${SKU}`)).toHaveValue(OWN)
  await page.getByTestId('line-add-item').first().selectOption(SVC)
  await page.getByTestId('so-currency').selectOption('USD')
  await page.getByTestId(`qty-${SKU}`).fill('10'); await page.getByTestId(`amti-${SKU}`).fill('21'); await expect(page.getByTestId(`amt-${SKU}`)).toHaveValue('20')
  await page.getByTestId(`amti-${SVC}`).fill('10.5'); await expect(page.getByTestId(`amt-${SVC}`)).toHaveValue('10')
  await shot(page, 'EV-02-sales-order-usd-filled')
  await page.getByTestId('so-save').click()
  await expect(toast(page)).toContainText(/draft/i)
  so = (await list(page, '/sales-orders')).find(x => x.customerName === NAME)!
  so = await order(page); cust = await get(page, `/customers/${so.customerId}`)
  expect([so.status, so.currency, so.lines[0].description]).toEqual(['draft', 'USD', OWN])
})

test('Sales: Edit order keeps the dollars, the prices and the description, with a service on it; then it is submitted', async ({ page }) => {
  await signIn(page, 'aisha'); await openRow(page, '/#/sales/orders', so.docNo)
  await page.getByTestId('so-amend').click()
  await expect(page.getByTestId('so-currency')).toHaveValue('USD'); await expect(page.getByTestId(`amt-${SKU}`)).toHaveValue('20'); await expect(page.getByTestId(`amti-${SKU}`)).toHaveValue('21')
  await expect(page.getByTestId(`desc-${SKU}`)).toHaveValue(OWN)
  await page.getByTestId(`qty-${SVC}`).fill('2'); await shot(page, 'EV-03-sales-edit-order'); await page.getByTestId('so-amend-save').click(); await expect(toast(page)).toContainText('still a draft')
  const now = await order(page); expect([now.currency, Number(now.fxTotal), now.lines[0].description]).toEqual(['USD', 231, OWN]); expect(Number(now.total)).toBe(848.35)
  await shot(page, 'EV-04-sales-draft-order');
  await page.getByTestId('so-submit').click(); await expect(page.getByTestId('so-submit')).toHaveCount(0)
  expect((await order(page)).status).not.toBe('draft'); await shot(page, 'EV-05-sales-order-submitted');
})

test('Dubai storekeeper: 6 of 10 go out; the note prints the line description and no price; Edit order is gone', async ({ page }) => {
  await signIn(page, KEEPER, KPW); await openRow(page, '/#/sales/orders', so.docNo); await expect(page.getByTestId('so-amend')).toHaveCount(0);
  await shot(page, 'EV-06-storekeeper-order')
  const dn = (await post(page, `/sales-orders/${so.id}/deliver`, { lines: [{ lineNo: 1, qty: 6 }] })).delivery
  expect(await onHand(page, SKU, WH)).toBe(0)
  await openRow(page, '/#/sales/delivery-notes', dn.docNo); await page.getByTestId('dn-print').click()
  const paper = page.getByTestId('doc-preview'); await expect(paper).toContainText(OWN); await expect(paper).toContainText('Rana Aziz'); await expect(paper).not.toContainText('126')
  await shot(page, 'EV-07-storekeeper-delivery-note')
  await signIn(page, 'aisha'); await openRow(page, '/#/sales/orders', so.docNo); await expect(page.getByTestId('so-amend')).toHaveCount(0)
})

test('Finance: the part delivered is invoiced, and the customer page shows it with Receive payment once and no Edit', async ({ page }) => {
  await signIn(page, 'layla'); const inv = await post(page, `/sales-orders/${so.id}/invoice`)
  await signIn(page, 'arjun'); await openRow(page, '/#/sales/invoices', inv.docNo)
  await page.getByTestId('inv-print').click(); const paper = page.getByTestId('doc-preview')
  for (const x of [OWN, 'USD', NAME, 'Marina Walk 3', 'Osram']) await expect(paper).toContainText(x)
  await shot(page, 'EV-08-finance-invoice-preview'); await page.getByTestId('doc-close').click()
  await go(page, `/#/crm/customers`); await openRow(page, '/#/crm/customers', NAME)
  await expect(drawer(page)).toContainText(inv.docNo); await expect(drawer(page).getByRole('button', { name: /^Receive payment$/ })).toHaveCount(1)
  await expect(drawer(page).getByRole('button', { name: /^Edit/ })).toHaveCount(0)
  await shot(page, 'EV-09-finance-customer-page')
})

test('Owner: the item page says Back order; a purchase order is raised from the back order with the cost with tax', async ({ page }) => {
  await signIn(page, 'layla'); await openRow(page, '/#/inventory/items', SKU)
  await expect(drawer(page)).toContainText(/Back order/); await expect(drawer(page)).not.toContainText('Stock healthy'); await shot(page, 'EV-10-owner-item-back-order')
  await go(page, '/#/inventory/back-orders'); const row = page.getByRole('row', { name: new RegExp(so.docNo) }).first(); await expect(row).toContainText('4')
  await row.getByTestId(/^bo-po/).click(); const box = page.locator('.modal').last()
  await page.getByTestId('bo-supplier').selectOption(sup.id)
  await expect(box.getByTestId(`item-facts-${SKU}`)).toContainText('Osram')
  await page.getByTestId('bo-cost-tax').fill('42'); await expect(page.getByTestId('bo-cost')).toHaveValue('40')
  await shot(page, 'EV-12-owner-back-order-raise-po')
  await page.getByTestId('bo-save').click(); await expect(box).toHaveCount(0)
  await expect(row.getByTestId(/^bo-po/)).toHaveCount(0) // sourced: the step is done
  po = (await list(page, '/purchase-orders')).find(x => x.supplierName === sup.name)!
  await openRow(page, '/#/procurement/orders', po.docNo); await expect(drawer(page)).toContainText('Track light 20W')
  await shot(page, 'EV-13-owner-purchase-order')
  po = await get(page, `/purchase-orders/${po.id}`); expect([Number(po.lines[0].qty), Number(po.lines[0].unitPrice), Number(po.total)]).toEqual([4, 40, 168])
  if (po.status === 'draft') await post(page, `/purchase-orders/${po.id}/confirm`)
})

test('the goods arrive in two parts, are held for the order, go out and are billed; the item is no longer on back order', async ({ page }) => {
  await signIn(page, KEEPER, KPW); await post(page, `/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: 1, qty: 1 }] })
  await openRow(page, '/#/inventory/items', SKU); await expect(drawer(page)).toContainText('Back order 3 PCS');
  await post(page, `/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: 1, qty: 3 }] })
  await openRow(page, '/#/inventory/items', SKU); await expect(drawer(page)).toContainText('All reserved'); await expect(drawer(page)).not.toContainText('Back order 3'); await shot(page, 'EV-14-storekeeper-item-all-reserved')
  await post(page, `/sales-orders/${so.id}/deliver`, { lines: [{ lineNo: 1, qty: 4 }] }); expect(await onHand(page, SKU, WH)).toBe(0)
  await signIn(page, 'arjun'); await openRow(page, '/#/crm/suppliers', sup.name)
  await expect(drawer(page).getByTestId('profile-edit')).toHaveCount(1); await shot(page, 'EV-15-finance-supplier-page')
  await openRow(page, '/#/procurement/orders', po.docNo); await page.getByTestId('po-bill').click()
  await page.getByTestId(`bill-po-price-tax-${SKU}`).fill('42'); await expect(page.getByTestId(`bill-po-price-${SKU}`)).toHaveValue('40'); await shot(page, 'EV-16-finance-bill')
})

/** Every form that lists items: the SKU, name, brand and description on the line; where it is priced, the price with tax. */
const FORMS: [who: string, route: string, button: RegExp, priced: boolean, party?: string][] = [
  ['aisha', 'sales/enquiries', /New enquiry/, false], ['aisha', 'sales/quotations', /New quotation/, true, 'qn-customer'], ['aisha', 'sales/orders', /New (sales )?order/, true, 'so-customer'],
  ['layla', 'sales/invoices', /New invoice/, true, 'so-customer'], ['layla', 'procurement/orders', /New (purchase )?order/, true, 'po-supplier'], ['yousuf', 'inventory/transfers', /(New transfer|Request)/, false],
]
for (const [who, route, button, priced, party] of FORMS) test(`${who}: ${route} shows the four details of an item${priced ? ' and both prices' : ''}`, async ({ page }) => {
  await signIn(page, who); await go(page, `/#/${route}`); await page.getByRole('button', { name: button }).first().click()
  if (party) await page.getByTestId(party).selectOption(party.startsWith('po') ? sup.id : cust.id)
  await page.getByTestId('line-add-item').first().selectOption(SKU)
  const d = drawer(page); await expect(d.getByTestId(`item-brand-${SKU}`).first()).toContainText('Osram'); await expect(d).toContainText(NAMEI); await expect(d.getByTestId(`desc-${SKU}`)).toHaveValue('Track light 20W')
  if (priced) { await page.getByTestId(`amti-${SKU}`).fill('10'); await expect(page.getByTestId(`amt-${SKU}`)).toHaveValue(/^9\.52/) }
  await expect(d.getByRole('button', { name: /save draft/i })).toHaveCount(0); await expect(d.getByRole('button', { name: /^Save$/ })).toHaveCount(1) // one Save, never "Save draft"
  await page.getByTestId(`desc-${SKU}`).scrollIntoViewIfNeeded(); await shot(page, `EV-20-${who}-${route.replace('/', '-')}`)
})

test('the forms that had been left out: a lead, a recurring invoice, a pick list and a new template', async ({ page }) => {
  await signIn(page, 'layla')
  await go(page, '/#/crm/leads'); await page.getByRole('button', { name: /New lead/ }).first().click(); await page.getByTestId('lead-item-add').click(); await page.getByTestId('lead-item-0').selectOption(SKU)
  await expect(page.getByTestId(`item-desc-${SKU}`)).toContainText('Track light 20W'); await page.getByTestId('lead-item-0').scrollIntoViewIfNeeded(); await shot(page, 'EV-30-lead-products')
  await go(page, '/#/finance/recurring'); await page.getByRole('button', { name: /New/ }).first().click(); await page.getByTestId('rec-item-0').selectOption(SKU)
  await expect(page.getByTestId(`item-brand-${SKU}`)).toContainText('Osram'); await expect(page.getByTestId('rec-line-0')).toHaveValue('Track light 20W'); await shot(page, 'EV-31-recurring-invoice')
  await go(page, '/#/inventory/variants'); await page.getByTestId('var-new').click()
  await page.getByTestId('var-cost-tax').fill('10.5'); await expect(page.getByTestId('var-cost')).toHaveValue('10'); await page.getByTestId('var-price-tax').fill('10'); await expect(page.getByTestId('var-price')).toHaveValue('9.5238')
  const code = `EVT${n.slice(-5)}`; await page.getByTestId('var-sku').fill(code); await page.getByTestId('var-name').fill(`Spot ${n}`); await page.getByTestId('var-v1').fill('5W, 7W'); await page.getByTestId('var-v2').fill('White'); await shot(page, 'EV-32-new-template'); await page.getByTestId('var-save').click()
  await expect(toast(page)).toContainText('created with 2 variants')
  await post(page, '/adjustments', { wh: WH, reason: 'found', lines: [{ sku: SKU, qty: 5, unitCost: '40' }] })
  const o = await post(page, '/sales-orders', { customerId: cust.id, wh: WH, date: today, lines: [{ sku: SKU, qty: 2, unitPrice: '100' }] }); if (o.status === 'draft') await post(page, `/sales-orders/${o.id}/confirm`)
  await signIn(page, KEEPER, KPW); await post(page, '/pick-lists', { wh: WH, soIds: [o.id] })
  await go(page, '/#/inventory/pick-lists'); await page.locator('main tbody tr', { hasText: /PICK|PL-/ }).first().click()
  await expect(page.getByTestId('pick-lines').getByTestId(`item-brand-${SKU}`)).toContainText('Osram'); await shot(page, 'EV-33-storekeeper-pick-list')
})

test('the customer and supplier pages show each order at its own total: discounted, and with a zero-rated line', async ({ page }) => {
  await signIn(page, 'layla')
  const c = await post(page, '/customers', { name: `Rated ${n}`, city: 'Dubai', state: 'Dubai', country: 'AE' }), s = await post(page, '/suppliers', { name: `Rated Supply ${n}`, city: 'Dubai', state: 'Dubai', country: 'AE' })
  const sold = [{ sku: SKU, qty: 2, unitPrice: '100' }, { sku: SVC, qty: 1, unitPrice: '50', taxCode: 'ZR' }]
  const o = await post(page, '/sales-orders', { customerId: c.id, wh: WH, date: today, docDiscount: '10', lines: sold })
  const q = await post(page, '/quotations', { customerId: c.id, branchId: (await get(page, `/sales-orders/${o.id}`)).branchId, wh: WH, date: today, validUntil: today, lines: sold })
  const p = await post(page, '/purchase-orders', { supplierId: s.id, wh: WH, date: today, docDiscount: '10', lines: [{ sku: SKU, qty: 4, unitPrice: '40' }, { sku: 'LED-12', qty: 1, unitPrice: '30', taxCode: 'ZR' }] })
  const money = (v: unknown) => Number(v).toLocaleString('en-US', { minimumFractionDigits: 2 })
  // 200 + 5% + 50 with no VAT, not 5% on everything (262.50)
  expect(Number(q.total)).toBe(260); expect(Number(o.total)).toBeLessThan(252); expect(Number(p.total)).toBeLessThan(189)
  await openRow(page, '/#/crm/customers', c.name)
  for (const x of [o, q]) await expect(drawer(page).getByRole('row', { name: new RegExp(x.docNo) }).first(), x.docNo).toContainText(money(x.total))
  await shot(page, 'EV-40-customer-page-order-totals')
  await openRow(page, '/#/crm/suppliers', s.name)
  await expect(drawer(page).getByRole('row', { name: new RegExp(p.docNo) }).first()).toContainText(money(p.total))
  await expect(drawer(page)).toContainText('POs to receive'); await shot(page, 'EV-41-supplier-page-order-totals')
})
