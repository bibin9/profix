import { test, expect, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'

/* 25 Dec (client): "we have multiple profile pages for customers, suppliers and item: keep only one and add complete details,
   … address details, phone, everything should be near to customer names, supplier names, also salesman under customer".
   One page each, the same whichever link opens it, with the contact strip under the name and every field of the master. */
const SHOTS = process.env.SHOTS_DIR ?? 'test-results/one-profile-page'
mkdirSync(SHOTS, { recursive: true })
const n = String(Date.now()).slice(-6), PDF = (page: Page) => page.locator('[data-testid="print-frame"][data-doc="profile"]').last()
const CUST = `Al Noor Interiors ${n} LLC`, SUPP = `Shenzhen Bright ${n} Co.`, OLD = `Closed Trading ${n} LLC`, ITEM = `PRO-${n}`, SVC = `INST-${n}`
test.describe.configure({ mode: 'serial' })
let cust = '', supp = '', old = '', bare = ''
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill('Profix-e2e-2026'); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const dr = (page: Page) => page.locator('.drawer').last()
const t = (page: Page, id: string) => dr(page).getByTestId(id)
const shot = async (page: Page, name: string) => { await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
/** The whole page in one picture. */
const shotAll = async (page: Page, name: string) => {
  const v = page.viewportSize()!, h = await dr(page).locator('.drawer-body').evaluate(e => e.scrollHeight)
  await page.setViewportSize({ width: v.width, height: Math.min(4500, h + 420) }); await shot(page, name); await page.setViewportSize(v)
}
const post = async (page: Page, path: string, data: object, method: 'post' | 'put' = 'post') => { const r = await page.request[method]('/api' + path, { data }); expect(r.status(), `${path} ${await r.text()}`).toBe(200); return r.json() }
const panel = async (page: Page, spec: object) => { await page.goto(`/?panel=${encodeURIComponent(JSON.stringify(spec))}#/home`); await expect(t(page, 'profile')).toBeVisible({ timeout: 20_000 }) }
const names = (page: Page) => dr(page).locator('.drawer-foot .btn:visible').allInnerTexts()

test('set up: a customer and a supplier with every detail, one with almost none, a stock item and a service', async ({ page }) => {
  await signIn(page, 'layla')
  const man = await post(page, '/salesmen', { name: `Omar Haddad ${n}`, code: `OH${n.slice(-3)}`, area: 'Dubai' })
  const addr = { address: 'Warehouse 14, Street 8', address2: 'Office 203', area: 'Al Quoz Industrial 3', city: 'Dubai', state: 'Dubai', poBox: '34567', country: 'AE' }
  cust = (await post(page, '/customers', { name: CUST, partyType: 'company', legalName: `${CUST} (Branch)`, contact: 'Huda Karim', contactTitle: 'Ms', phone: '501234567', phoneCode: '+971', email: `huda.${n}@alnoor.example`, ...addr, trn: `1009${n}00003`,
    vatStatus: 'registered', ctNo: `CT-${n}`, tradeLicenceNo: `DED-${n}`, tradeLicenceExpiry: '2028-06-30', creditDays: 45, creditLimit: '75000', category: 'Signage', customerType: 'Trade', slab: 'A', defaultDiscount: '5', salesmanId: man.id,
    bankName: 'Customer Secret Bank', bankAccountNo: '998877', stage: 'Customer' })).id
  supp = (await post(page, '/suppliers', { name: SUPP, partyType: 'company', contact: 'Li Wei', phone: '75588887777', phoneCode: '+86', email: `sales.${n}@bright.example`, address: '88 Nanshan Road', city: 'Shenzhen', postalCode: '518000', country: 'CN', vatStatus: 'outside',
    foreignTaxNo: `CNTAX${n}`, creditDays: 60, bankName: 'Bank of China', bankAccountNo: '6217000', swift: 'BKCHCNBJ' })).id
  old = (await post(page, '/customers', { name: OLD, contact: 'Nobody', phone: '43334444', phoneCode: '+971' })).id
  bare = (await post(page, '/customers', { name: `Bare ${n}` })).id
  await post(page, '/items', { sku: ITEM, name: `Panel ${n}`, barcode: `62910${n}77`, uom: 'PCS', category: 'Lighting', stdCost: '20', salePrice: '55', minPrice: '40', reorderLevel: '12', hsCode: '940511', origin: 'CN', brand: 'Philips', division: 'Lighting', color: 'Warm white', size: '60x60',
    partNumber: `MK-${n}`, oldCode: `OLD-${n}`, description: 'Recessed panel, dimmable', bin: 'A-02-1' })
  await post(page, '/items', { sku: SVC, name: `Installation ${n}`, uom: 'PCS', kind: 'service', salePrice: '150' })
  const inv = await post(page, '/sales-invoices', { customerId: cust, wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: 'LED-12', qty: '3', unitPrice: '100' }] })
  expect(inv.docNo).toBeTruthy()
})

test('Owner: the customer page shows phone, email, contact, salesman, TRN and address under the name, then every detail', async ({ page }) => {
  await signIn(page, 'layla'); await page.goto('/#/masters/customers')
  await page.getByRole('row', { name: new RegExp(CUST) }).first().click()
  await expect(t(page, 'profile')).toBeVisible(); await expect(page.locator('.drawer')).toHaveCount(1)
  await expect(dr(page).locator('h2')).toContainText(CUST)
  await expect(t(page, 'contact-phone').locator('a')).toHaveAttribute('href', 'tel:+971501234567')
  await expect(t(page, 'contact-email').locator('a')).toHaveAttribute('href', `mailto:huda.${n}@alnoor.example`)
  await expect(t(page, 'contact-person')).toContainText('Huda Karim'); await expect(t(page, 'contact-salesman')).toHaveText(`Omar Haddad ${n}`); await expect(t(page, 'contact-trn')).toHaveText(`1009${n}00003`)
  for (const w of ['Warehouse 14, Street 8', 'Office 203', 'Al Quoz Industrial 3', 'Dubai', '34567', 'United Arab Emirates']) await expect(t(page, 'contact-address')).toContainText(w)
  // seen without scrolling, straight under the name
  const h = await dr(page).locator('h2').boundingBox(), c = await t(page, 'contact-strip').boundingBox(); expect(c!.y - (h!.y + h!.height)).toBeLessThan(70)
  for (const w of [`${CUST} (Branch)`, 'Signage', 'Trade', `CT-${n}`, `DED-${n}`, '30 Jun 2028', '45 days', 'AED 75,000.00', '5%', 'Standard selling', 'UAE, VAT registered']) await expect(t(page, 'party-details')).toContainText(w)
  // a customer's bank details are kept on file but not shown (BRD BR-05)
  await expect(dr(page)).not.toContainText('Customer Secret Bank')
  await expect(t(page, 'profile-tx').locator('tbody tr')).toHaveCount(1); await expect(t(page, 'profile-tx')).toContainText('AED 315.00')
  for (const id of ['party-profile', 'item-profile']) await expect(page.getByTestId(id)).toHaveCount(0)
  await shot(page, '01-owner-customer-top'); await shotAll(page, '02-owner-customer-whole-page')
  // jump bar
  await t(page, 'profile-jump-tx').click(); await expect(t(page, 'profile-tx')).toBeInViewport()
  // printed with the same details
  await t(page, 'profile-print').click(); await expect(PDF(page)).toBeAttached()
  const text = await PDF(page).contentFrame().locator('body').innerText()
  for (const w of [`Omar Haddad ${n}`, 'Al Quoz Industrial 3', `huda.${n}@alnoor.example`, `CT-${n}`]) expect(text).toContain(w)
  // money in, from the same page, then the button is gone
  await t(page, 'profile-receive').click(); await page.getByTestId('rcpt-invoices').getByRole('checkbox').first().check(); await page.getByTestId('rcpt-save').click(); await expect(page.getByText(/RCT-/).first()).toBeVisible()
  await panel(page, { kind: 'party', type: 'customers', id: cust }); await expect(t(page, 'start-invoice')).toBeVisible(); await expect(t(page, 'profile-receive')).toHaveCount(0)
  await expect(t(page, 'profile-tx')).toContainText('Receipt'); await shot(page, '03-owner-customer-paid-no-receive-button')
})

test('Owner: every link opens that same page, and Recent lists the record once', async ({ page }) => {
  await signIn(page, 'layla'); await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.includes('recent')) localStorage.removeItem(k) })
  await panel(page, { kind: 'profile', of: { type: 'customers', id: cust } }); await expect(t(page, 'contact-salesman')).toHaveText(`Omar Haddad ${n}`)
  await page.getByTestId('drawer-close').last().click()
  await page.goto('/#/sales/invoices'); await page.getByRole('row', { name: new RegExp(CUST) }).first().getByTestId('profile-link-customers').click(); await expect(t(page, 'contact-strip')).toBeVisible()
  await page.getByTestId('drawer-close').last().click()
  await page.getByTestId('recent-btn').click(); await expect(page.getByTestId('recent-row').filter({ hasText: CUST })).toHaveCount(1); await shot(page, '04-recent-lists-customer-once')
})

test('Owner: edit on top of the page, save, and the page shows the change; details missing read Not set', async ({ page }) => {
  await signIn(page, 'layla'); await panel(page, { kind: 'party', type: 'customers', id: bare })
  await expect(t(page, 'contact-phone')).toHaveText('Not set'); await expect(t(page, 'contact-email')).toHaveText('Not set'); await expect(t(page, 'contact-salesman')).toHaveText('Not set'); await shot(page, '05-owner-customer-missing-details')
  await panel(page, { kind: 'party', type: 'customers', id: cust }); await t(page, 'profile-edit').click(); await expect(dr(page)).toContainText('Edit')
  await page.getByTestId('party-contact').fill('Sami Aziz'); await page.getByTestId('party-save').click()
  await expect(page.getByTestId('party-save')).toHaveCount(0); await expect(t(page, 'contact-person')).toContainText('Sami Aziz'); await shot(page, '05b-owner-customer-after-edit')
})

test('Owner: an inactive customer keeps its page and details, and starts nothing new', async ({ page }) => {
  await signIn(page, 'layla'); await panel(page, { kind: 'party', type: 'customers', id: old })
  await t(page, 'active-off').click(); await page.getByTestId('active-off-confirm').click(); await expect(page.locator('.toast').last()).toContainText('is inactive')
  await panel(page, { kind: 'party', type: 'customers', id: old }); await expect(t(page, 'contact-phone')).toContainText('+971')
  for (const id of ['start-invoice', 'party-new-deal', 'party-start', 'active-off', 'party-merge']) await expect(t(page, id)).toHaveCount(0)
  await expect(t(page, 'active-on')).toBeVisible(); await shot(page, '06-owner-inactive-customer')
})

test('Owner: the supplier page has contact, address and bank details, and no salesman', async ({ page }) => {
  await signIn(page, 'layla'); await panel(page, { kind: 'party', type: 'suppliers', id: supp })
  await expect(t(page, 'contact-phone')).toContainText('+86'); await expect(t(page, 'contact-address')).toContainText('88 Nanshan Road'); await expect(t(page, 'contact-address')).toContainText('China'); await expect(t(page, 'contact-salesman')).toHaveCount(0)
  await expect(t(page, 'party-details')).toContainText(`CNTAX${n}`); await expect(t(page, 'party-bank-view')).toContainText('BKCHCNBJ'); await expect(t(page, 'profile-pay')).toHaveCount(0)
  await shot(page, '07-owner-supplier-top'); await shotAll(page, '08-owner-supplier-whole-page')
})

test('Owner: the item page has stock and prices under the name, every detail, every movement', async ({ page }) => {
  await signIn(page, 'layla'); await panel(page, { kind: 'profile', of: { type: 'items', id: ITEM } })
  for (const w of [`MK-${n}`, `OLD-${n}`, '940511', 'China', 'Philips', 'Warm white', '60x60', 'A-02-1', 'AED 40.00', '12 PCS', 'Recessed panel, dimmable']) await expect(dr(page)).toContainText(w)
  await expect(t(page, 'item-head-onhand')).toContainText('0 PCS'); await shotAll(page, '09-owner-item-whole-page')
  await panel(page, { kind: 'item', sku: 'LED-12' }); await expect(t(page, 'profile-tx')).toContainText('Sales delivery')
  await t(page, 'profile-filter').selectOption('Opening'); await expect(t(page, 'profile-tx')).not.toContainText('Sales delivery')
  await t(page, 'item-tab-sales').click(); await expect(t(page, 'profile-filter')).toHaveCount(0); await t(page, 'item-tab-moves').click(); await shot(page, '10-owner-item-with-movements')
})

test('Owner: a service has no stock figures, transfer or purchase order', async ({ page }) => {
  await signIn(page, 'layla'); await panel(page, { kind: 'item', sku: SVC })
  await expect(t(page, 'item-details')).toContainText('Service'); await expect(t(page, 'item-head')).not.toContainText('Stock tracked'); await expect(t(page, 'item-head-onhand')).toHaveCount(0)
  for (const id of ['item-start-transfer', 'item-stock-table']) await expect(t(page, id)).toHaveCount(0); expect((await names(page)).join()).not.toContain('purchase order'); await shot(page, '11-owner-service-item')
})

test('Finance: sees the details and may record a receipt; cannot edit or merge', async ({ page }) => {
  await signIn(page, 'arjun'); await panel(page, { kind: 'party', type: 'customers', id: cust })
  await expect(t(page, 'contact-salesman')).toHaveText(`Omar Haddad ${n}`); await expect(t(page, 'profile-edit')).toHaveCount(0); await expect(t(page, 'party-merge')).toHaveCount(0); await expect(t(page, 'start-receipt')).toBeVisible(); await shot(page, '12-finance-customer')
  await panel(page, { kind: 'party', type: 'suppliers', id: supp }); await expect(t(page, 'party-bank-view')).toBeVisible(); await shot(page, '13-finance-supplier')
})

test('Sales: edits and invoices a customer, cannot take money; an item shows no cost and no Edit', async ({ page }) => {
  await signIn(page, 'aisha'); await panel(page, { kind: 'party', type: 'customers', id: cust })
  await expect(t(page, 'contact-phone')).toContainText('+971'); await expect(t(page, 'profile-edit')).toBeVisible(); await expect(t(page, 'start-invoice')).toBeVisible(); await expect(t(page, 'profile-receive')).toHaveCount(0); await shot(page, '14-sales-customer')
  await panel(page, { kind: 'item', sku: 'LED-12' }); await expect(t(page, 'item-edit-btn')).toHaveCount(0); await expect(t(page, 'item-avg-restricted')).toHaveText('Restricted')
  await t(page, 'profile-print').click(); await expect(PDF(page)).toBeAttached(); expect(await PDF(page).contentFrame().locator('body').innerText()).toContain('Restricted'); await shot(page, '15-sales-item')
})

test('Warehouse in Sharjah: the item page shows their own branch, on a phone too', async ({ page }) => {
  await signIn(page, 'yousuf'); await panel(page, { kind: 'item', sku: 'LED-12' })
  await expect(t(page, 'item-stock-table')).toContainText('Sharjah'); await expect(t(page, 'item-stock-table')).not.toContainText('Dubai Main'); await expect(t(page, 'item-edit-btn')).toBeVisible(); await shot(page, '16-warehouse-item')
  await page.setViewportSize({ width: 390, height: 844 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true); await shot(page, '17-warehouse-item-phone')
})

test('phone, Arabic and dark: the contact strip stays under the name and fits', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await signIn(page, 'aisha'); await panel(page, { kind: 'party', type: 'customers', id: cust })
  await expect(t(page, 'contact-address')).toBeInViewport(); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true); await shot(page, '18-sales-customer-phone')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) { try { const v = JSON.parse(localStorage.getItem(k)!); if (v && typeof v === 'object' && 'currentUser' in v) localStorage.setItem(k, JSON.stringify({ ...v, lang: 'ar', dark: true })) } catch { /* not settings */ } } })
  await panel(page, { kind: 'party', type: 'customers', id: cust })
  await expect(t(page, 'contact-phone')).toContainText('+971 501234567'); await shotAll(page, '19-sales-customer-arabic-dark')
})

test('all buttons are in the bottom bar, each once, for every role, and Edit at the top; more details are at the top', async ({ page }) => {
  // every button on the page that starts something or acts on the record itself
  const acts = '[data-testid^="start-"], [data-testid^="pending-"][data-testid$="-party"], [data-testid^="p360-add-"], [data-testid="party-new-deal"], [data-testid="profile-receive"], [data-testid="profile-pay"], [data-testid="profile-print"]'
  for (const who of ['layla', 'arjun', 'aisha', 'yousuf']) {
    await page.context().clearCookies(); await signIn(page, who)
    for (const type of ['customers', 'suppliers'] as const) {
      await panel(page, { kind: 'party', type, id: type === 'customers' ? cust : supp }); await expect(t(page, 'party-details')).toBeVisible()
      const all = await dr(page).locator(acts).evaluateAll(b => b.map(x => x.getAttribute('data-testid'))), foot = await dr(page).locator('.drawer-foot').locator(acts).evaluateAll(b => b.map(x => x.getAttribute('data-testid')))
      expect(all, `${who} ${type}: nothing outside the bottom bar`).toEqual(foot); expect(new Set(all).size, `${who} ${type}`).toBe(all.length)
      // 27 Dec: Edit stands at the top, in the one place it has on every screen
      expect(await t(page, 'profile-edit').count(), `${who} ${type}: Edit only at the top`).toBe(await dr(page).locator('.drawer-head .ed-edit [data-testid="profile-edit"]').count())
      const words = (await names(page)).map(w => w.trim()).filter(Boolean); expect(new Set(words).size, `${who} ${type}: ${words.join(', ')}`).toBe(words.length)
      expect(await dr(page).locator('.drawer-foot .btn-primary').count()).toBeLessThanOrEqual(1)
      await shot(page, `20-${who}-${type}-buttons`)
    }
  }
  // HR has no customer or supplier page at all
  await page.context().clearCookies(); await signIn(page, 'mariam'); await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'party', type: 'customers', id: cust }))}#/home`)
  await expect(page.getByRole('navigation', { name: 'Main menu' })).toBeVisible(); await expect(page.getByTestId('party-details')).toHaveCount(0)
  // on a phone the main step stays in view and the rest is one tap away
  await page.context().clearCookies(); await page.setViewportSize({ width: 390, height: 844 }); await signIn(page, 'layla'); await panel(page, { kind: 'party', type: 'customers', id: cust })
  await expect(t(page, 'start-invoice')).toBeInViewport(); await expect(t(page, 'profile-edit')).toBeInViewport(); await dr(page).getByRole('button', { name: 'More', exact: true }).click(); await expect(t(page, 'start-quote')).toBeInViewport(); await shot(page, '20-phone-more-buttons')
})

test('details at the top: latest activity for a customer and a supplier, and back order for an item but not a service', async ({ page }) => {
  await signIn(page, 'layla')
  await post(page, '/purchase-orders', { supplierId: supp, wh: 'WH-DXB-MAIN', lines: [{ sku: ITEM, qty: '4', unitPrice: '20' }] })
  // five ordered with none in stock: all five wait as a back order
  const so = await post(page, '/sales-orders', { customerId: cust, wh: 'WH-DXB-MAIN', lines: [{ sku: ITEM, qty: '5', unitPrice: '55' }] }), soId = so.id ?? so.order?.id
  if ((await (await page.request.get(`/api/sales-orders/${soId}`)).json()).status === 'draft') await post(page, `/sales-orders/${soId}/confirm`, {})
  await panel(page, { kind: 'party', type: 'customers', id: cust }); for (const w of ['Latest activity', 'Last invoice', 'Last sales order', 'Last receipt', 'First transaction']) await expect(t(page, 'party-details')).toContainText(w)
  await shot(page, '21-customer-latest-activity')
  // a document named there opens with one click
  await t(page, 'party-details').getByRole('button', { name: /^INV-/ }).click(); await expect(dr(page).locator('h2')).toContainText('INV-')
  await panel(page, { kind: 'party', type: 'suppliers', id: supp }); await expect(t(page, 'party-details')).toContainText('Last purchase order'); await shot(page, '21-supplier-latest-activity')
  await panel(page, { kind: 'item', sku: ITEM }); await expect(t(page, 'item-head-backorder')).toHaveText('5 PCS'); await expect(t(page, 'item-flag-back')).toHaveText('Back order 5 PCS'); await expect(t(page, 'item-flag-ok')).toHaveCount(0); await shot(page, '22-item-back-order')
  await panel(page, { kind: 'item', sku: 'LED-12' }); await expect(t(page, 'item-head-backorder')).toContainText(/\d/); await expect(t(page, 'item-head-reserved')).toContainText(/\d/); await expect(t(page, 'item-head-onorder')).toContainText(/\d/)
  await expect(t(page, 'item-details')).toContainText('Last sold'); await shot(page, '23-item-last-sold')
  await panel(page, { kind: 'item', sku: SVC }); await expect(t(page, 'item-details')).toBeVisible(); await expect(t(page, 'item-head-backorder')).toHaveCount(0)
})

test('the stock label says what is true: no stock, all reserved, back order or healthy', async ({ page }) => {
  await signIn(page, 'layla'); const wh = 'WH-DXB-MAIN'
  const make = async (k: string) => { const sku = `LBL${k}-${n}`; await post(page, '/items', { sku, name: `Label ${k} ${n}`, uom: 'PCS', category: 'Lighting', stdCost: '10', salePrice: '20', reorderLevel: '0' }); return sku }
  const stock = async (sku: string, qty: string) => { const po = await post(page, '/purchase-orders', { supplierId: supp, wh, lines: [{ sku, qty, unitPrice: '10' }] }), id = po.id ?? po.order?.id
    const o = await (await page.request.get(`/api/purchase-orders/${id}`)).json(); if (o.status === 'draft') await post(page, `/purchase-orders/${id}/confirm`, {}); await post(page, `/purchase-orders/${id}/receive`, {}) }
  const order = async (sku: string, qty: string) => { const so = await post(page, '/sales-orders', { customerId: cust, wh, lines: [{ sku, qty, unitPrice: '20' }] }), id = so.id ?? so.order?.id
    if ((await (await page.request.get(`/api/sales-orders/${id}`)).json()).status === 'draft') await post(page, `/sales-orders/${id}/confirm`, {}) }
  const flags = async (sku: string, shows: string, words: string, name: string) => { await panel(page, { kind: 'item', sku }); await expect(t(page, shows)).toHaveText(words)
    await expect(dr(page).locator('[data-testid^="item-flag-"]')).toHaveCount(1); await shot(page, name) }
  const none = await make('A'), full = await make('B'), part = await make('C')
  await flags(none, 'item-flag-none', 'No stock', '24-label-no-stock')
  await stock(full, '6'); await flags(full, 'item-flag-ok', 'Stock healthy', '24-label-healthy')
  await order(full, '6'); await flags(full, 'item-flag-none', 'All reserved', '24-label-all-reserved')
  // part of the order can be met from stock, the rest waits
  await stock(part, '4'); await order(part, '10'); await panel(page, { kind: 'item', sku: part }); await expect(t(page, 'item-flag-back')).toHaveText('Back order 6 PCS'); await expect(t(page, 'item-flag-ok')).toHaveCount(0); await shot(page, '24-label-part-back-order')
  await panel(page, { kind: 'item', sku: SVC }); await expect(t(page, 'item-details')).toBeVisible(); await expect(dr(page).locator('[data-testid^="item-flag-"]')).toHaveCount(0)
  // the warehouse sees the same label
  await page.context().clearCookies(); await signIn(page, 'yousuf'); await flags(none, 'item-flag-none', 'No stock', '24-warehouse-label-no-stock')
})
