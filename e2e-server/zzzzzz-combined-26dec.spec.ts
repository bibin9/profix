import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { KEEPER, KPW, drawer, get, go, list, makeKeeper, openRow, post, shot, signIn, today, uniq, type Row } from './acceptance-helpers'
import { fullDetails } from './party-helpers'

/* Combined regression of the 26 Dec releases (PR 195 to 201), taken together: goods bought in dollars and sold, a return, a
   customer frozen after 60 days, a dollar journal with VAT traced from the VAT return, and one supplier paid; then every
   document of the set at each size, as each role. The item dropdown names the supplier and costs in AED throughout. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ mode: 'serial', timeout: 240_000 })
test.beforeEach(async ({ page }) => { forgetBranches(); page.on('pageerror', e => { throw e }) })
const n = uniq(), SKU = `CB-${n}`, WH = 'WH-DXB-MAIN', PHONE = { width: 390, height: 844 }, SMALL = { width: 360, height: 740 }, DESK = { width: 1440, height: 900 }
const SUP = `Shenzhen Lighting and Electrical Export ${n}`
const day = (k: number) => new Date(Date.now() + 4 * 3600000 + k * 86400000).toISOString().slice(0, 10)
let sup: Row, cust: Row, edge: Row, late: Row, po: Row, grn: Row, bill: Row, so: Row, inv: Row, dn: Row, cn: Row, quote: Row, jv: Row, pay: Row
const party = (extra: Row = {}) => ({ ...fullDetails(), country: 'AE', vatStatus: 'registered', vatTreatment: 'standard', tradeLicenceExpiry: '2099-06-30', creditLimit: '0', ...extra })
const box = (page: Page) => page.getByTestId('select-search').getByTestId('item-batches')
const pick = async (page: Page, sku = SKU) => {
  await page.getByTestId('line-add-item').last().click(); await page.getByTestId('select-search-input').fill(sku)
  await expect(box(page)).toHaveAttribute('data-sku', sku); await expect(box(page).getByText('Loading…')).toHaveCount(0)
}
const open = async (page: Page, kind: string, id: string) => { await page.goto('about:blank'); await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind, id }))}#/home`); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }); await expect(drawer(page)).toBeVisible({ timeout: 20_000 }) }
/** cut words, things off the screen, sideways slides, buttons on each other, and the hidden step bar */
const wrong = (page: Page) => page.evaluate(() => {
  const bad: string[] = [], shown = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2 && getComputedStyle(e).visibility !== 'hidden' }
  if (document.documentElement.scrollWidth > innerWidth + 1) bad.push('the page slides sideways')
  const el = [...document.querySelectorAll('.drawer')].at(-1); if (!el) return bad
  if (el.scrollWidth > el.clientWidth + 1) bad.push('the panel slides sideways')
  if ([...el.querySelectorAll('[data-testid="doc-steps"]')].some(shown)) bad.push('the step bar shows')
  const btns = [...el.querySelectorAll<HTMLElement>('.drawer-foot button, .drawer-strip button, .chain-links button, .chain-links a')].filter(shown)
  for (const [i, a] of btns.entries()) { const r = a.getBoundingClientRect(); if (r.left < -1 || r.right > innerWidth + 1) bad.push(`off the screen: ${a.textContent}`)
    for (const b of btns.slice(i + 1)) { const q = b.getBoundingClientRect(); if (!a.contains(b) && r.left < q.right - 2 && q.left < r.right - 2 && r.top < q.bottom - 2 && q.top < r.bottom - 2) bad.push(`${a.textContent} lies over ${b.textContent}`) } }
  if (innerWidth < 700) for (const t of el.querySelectorAll<HTMLElement>('table.dt')) if (shown(t) && !t.closest('details:not([open])') && t.scrollWidth > t.clientWidth + 1) bad.push(`a list slides sideways: ${t.textContent!.slice(0, 60)}`)
  for (const td of el.querySelectorAll<HTMLElement>('table.dt-stack td')) if (innerWidth < 700 && shown(td) && !td.closest('details:not([open])') && (td.scrollWidth > td.clientWidth + 1 || td.getBoundingClientRect().right > innerWidth + 1)) bad.push(`cut: ${td.textContent}`)
  return bad
})

test.beforeAll(async ({ browser }) => {
  await makeKeeper(browser)
  const page = await browser.newPage(); await signIn(page, 'layla')
  await page.request.put('/api/fx-rates', { data: { currency: 'USD', date: today(), rate: '3.6725' } })
  await post(page, '/items', { sku: SKU, name: `Flood light 50W ${n}`, brand: 'Osram', description: 'Flood light, warm white', uom: 'PCS', salePrice: '100', stdCost: '30' })
  sup = await post(page, '/suppliers', party({ name: SUP, currency: 'USD', allowedCurrencies: ['USD', 'AED'], creditDays: 30 }))
  cust = await post(page, '/customers', party({ name: `Marina Heights Contracting and General Maintenance ${n}`, creditDays: 30 }))
  edge = await post(page, '/customers', party({ name: `Sixty Days ${n}`, creditDays: 0 })); late = await post(page, '/customers', party({ name: `Past Sixty ${n}`, creditDays: 0 }))
  // before the walk's goods come: old invoices of another item
  await post(page, '/sales-invoices', { customerId: edge.id, wh: WH, date: day(-59), lines: [{ sku: 'LED-12', qty: 1 }] })
  await post(page, '/sales-invoices', { customerId: late.id, wh: WH, date: day(-61), lines: [{ sku: 'LED-12', qty: 1 }] })
  await page.close()
})

test('bought in dollars: the bill\'s supplier and its cost in AED show in the dropdown, beside an AED purchase of the same item', async ({ page }) => {
  await signIn(page, 'layla')
  po = await post(page, '/purchase-orders', { supplierId: sup.id, wh: WH, date: today(), fx: { currency: 'USD', rate: '3.6725', pricesIn: 'currency' }, lines: [{ sku: SKU, qty: '10', unitPrice: '10' }] })
  if (po.status === 'draft') await post(page, `/purchase-orders/${po.id}/confirm`)
  await post(page, `/purchase-orders/${po.id}/receive`, { date: today(), lines: [{ lineNo: 1, qty: '6' }] })
  grn = (await list(page, '/goods-receipts')).find(g => g.poId === po.id)!
  await signIn(page, 'arjun'); await go(page, '/#/finance/bills'); await page.getByTestId('bill-new').click(); await page.getByTestId('bill-mode-items').click(); await pick(page)
  // not billed yet: the receipt, its supplier, and dirhams
  await expect(box(page).getByTestId('ib-row-0')).toContainText(grn.docNo); await expect(box(page).getByTestId('ib-supplier-0')).toHaveText(SUP); await expect(box(page).getByTestId('ib-row-0')).toContainText('36.725')
  await shot(page, '01-finance-received-not-billed')
  bill = await post(page, '/purchase-bills', { supplierId: sup.id, supplierInvoiceNo: `SZ-${n}`, poId: po.id, date: today(), lines: [{ poLineNo: 1, qty: '6' }], fx: { currency: 'USD', rate: '3.6725' } })
  await post(page, '/purchase-bills', { supplierId: 's3', supplierInvoiceNo: `LO-${n}`, branchId: 'BR-DXB', wh: WH, lines: [{ sku: SKU, qty: '4', unitPrice: '40' }] })
  await go(page, '/#/sales/invoices'); await signIn(page, 'aisha'); await go(page, '/#/sales/orders'); await page.getByRole('button', { name: /New (sales )?order/ }).first().click()
  await page.getByTestId('so-customer').selectOption(cust.id); await pick(page)
  await expect(page.getByTestId(`ss-avail-${SKU}`)).toHaveText('Avail 10')
  const r = box(page).locator('tbody tr'); await expect(r).toHaveCount(2)
  await expect(r.nth(0)).toContainText(bill.docNo); await expect(r.nth(0)).toContainText('36.725'); await expect(r.nth(1)).toContainText('40.00')
  await expect(box(page).getByTestId('ib-average')).toContainText('38.035') // (6 x 36.725 + 4 x 40) / 10
  await shot(page, '02-sales-order-dropdown')
  await page.setViewportSize(PHONE); await page.waitForTimeout(300); expect.soft(await wrong(page)).toEqual([]); await shot(page, '02-sales-order-dropdown-phone')
})

test('sold in part, invoiced and returned: the oldest purchase goes first, the return goes back to it, and no customer is named as its supplier', async ({ page }) => {
  await signIn(page, 'aisha')
  quote = await post(page, '/quotations', { customerId: cust.id, branchId: 'BR-DXB', wh: WH, lines: [{ sku: SKU, qty: '8', unitPrice: '100' }] })
  so = await post(page, '/sales-orders', { customerId: cust.id, wh: WH, date: today(), lines: [{ sku: SKU, qty: '8', unitPrice: '100' }] }); await post(page, `/sales-orders/${so.id}/confirm`)
  await signIn(page, KEEPER, KPW); dn = (await post(page, `/sales-orders/${so.id}/deliver`, { lines: [{ lineNo: 1, qty: 7 }] })).delivery
  await signIn(page, 'arjun'); const v = await post(page, `/sales-orders/${so.id}/invoice`, { date: today(), lines: [{ lineNo: 1, qty: 7 }] }); inv = v.invoice ?? v
  cn = (await post(page, `/sales-invoices/${inv.id}/credit-note`, { reason: 'Damaged in transit', lines: [{ lineNo: 1, qty: '2', returnQty: '2' }] })).creditNote
  await signIn(page, 'layla'); await go(page, '/#/procurement/orders'); await page.getByRole('button', { name: /New purchase order/ }).first().click(); await pick(page)
  const r = box(page).locator('tbody tr'), said = await box(page).innerText()
  expect(said).not.toContain('Marina Heights')
  // 6 + 4 less 7 plus 2: five left, and the row totals say so
  expect((await r.evaluateAll(t => t.map(x => Number(x.querySelectorAll('td')[1]!.textContent)))).reduce((a, b) => a + b, 0)).toBe(5)
  await shot(page, '03-after-sale-and-return')
})

test('a dollar bill paid, and a dollar journal with VAT: the VAT return\'s figure opens the journal, in dollars and AED, on a computer and a phone', async ({ page }) => {
  await signIn(page, 'arjun')
  jv = await post(page, '/journals', { narration: `Dollar repairs with VAT ${n}`, branchId: 'BR-DXB', date: today(), fx: { currency: 'USD', rate: '3.6725' }, lines: [{ account: '6300', debit: '100', taxCode: 'SR' }, { account: '1110', credit: '105' }] })
  await go(page, '/#/finance/vat')
  const row = page.locator('tr[data-testid^="vat-row-9"]').first(), panel = page.getByTestId('vat-box-docs')
  await row.locator('.vat-fig').first().click(); await expect(panel).toContainText(bill.docNo)
  const mine = panel.locator('tbody tr', { hasText: jv.docNo ?? 'JV' }).filter({ hasText: '367.25' }); await expect(mine).toHaveCount(1); await shot(page, '04-vat-box-with-dollar-journal')
  await mine.click(); await expect(drawer(page)).toContainText('USD'); await expect(drawer(page)).toContainText('3.6725'); await expect(drawer(page)).toContainText('385.61'); await shot(page, '05-dollar-journal-over-the-box')
  await page.setViewportSize(PHONE); await page.waitForTimeout(300); expect.soft(await wrong(page)).toEqual([]); await shot(page, '05-dollar-journal-phone')
  await page.keyboard.press('Escape'); await expect(panel).toBeVisible(); expect.soft(await wrong(page)).toEqual([]); await shot(page, '04-vat-box-phone')
  pay = await post(page, '/supplier-payments', { supplierId: sup.id, amount: '100', bankAccount: '1110', date: today(), allocations: [{ billId: bill.id, amount: '100' }] })
})

test('an asset: the journal behind a month of depreciation and behind its sale opens, on a computer and a phone, and has no Delete', async ({ page }) => {
  await signIn(page, 'arjun')
  const [y, m] = today().split('-').map(Number), ym = (b: number) => { const t = y * 12 + m - 1 - b; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}` }
  const a = await post(page, '/assets', { name: `Forklift ${n}`, account: '1500', branchId: 'BR-SHJ', purchaseDate: `${ym(3)}-10`, cost: '12600', salvage: '600', lifeMonths: 60 })
  await post(page, '/assets/depreciate', { month: ym(2) }); await post(page, `/assets/${a.id}/dispose`, { date: today(), proceeds: '13000', bankAccount: '1110' })
  await open(page, 'asset', a.id)
  await drawer(page).getByRole('button', { name: 'Journal', exact: true }).click()
  await expect(page.getByTestId('jv-lines')).toContainText('200.00'); await expect(drawer(page)).toContainText('Automatic entry'); await expect(drawer(page).getByRole('button', { name: 'Delete' })).toHaveCount(0); await shot(page, '05-depreciation-journal')
  await page.setViewportSize(PHONE); await page.waitForTimeout(300); expect.soft(await wrong(page)).toEqual([]); await shot(page, '05-depreciation-journal-phone')
  await page.keyboard.press('Escape'); await page.getByTestId('asset-disposed').getByRole('button').click()
  await expect(page.getByTestId('jv-lines')).toContainText('13,000.00')
})

test('60 days: a customer on day 59 still buys, one on day 61 is frozen, for Sales on a computer and a phone, and Finance unlocks', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, '/#/sales/orders'); await page.getByRole('button', { name: /New (sales )?order/ }).first().click()
  await page.getByTestId('so-customer').selectOption(edge.id); await page.getByTestId('line-add-item').first().selectOption(SKU)
  await expect(page.getByTestId('frozen-banner')).toHaveCount(0); await expect(page.getByTestId('so-save')).toBeEnabled()
  await page.getByTestId('so-customer').selectOption(late.id); await expect(page.getByTestId('frozen-why')).toContainText('61 days'); await expect(page.getByTestId('so-save')).toBeDisabled(); await expect(page.getByTestId(`qty-${SKU}`)).toBeVisible()
  await shot(page, '06-sales-frozen'); await page.setViewportSize(PHONE); await page.waitForTimeout(300); expect.soft(await wrong(page)).toEqual([]); await shot(page, '06-sales-frozen-phone')
  await expect(page.locator('.flow-strip')).toHaveCount(0)
  await page.setViewportSize(DESK)
  await signIn(page, 'arjun'); await go(page, '/#/finance/reminders'); await expect(page.getByTestId('frozen-list')).toContainText(late.name); await expect(page.getByTestId('frozen-list')).not.toContainText(edge.name)
  await post(page, `/customer-freeze/${late.id}/unlock`, { reason: 'Paid today' })
  await signIn(page, 'aisha'); await go(page, '/#/sales/orders'); await page.getByRole('button', { name: /New (sales )?order/ }).first().click(); await page.getByTestId('so-customer').selectOption(late.id)
  await expect(page.getByTestId('frozen-banner')).toHaveCount(0)
})

test('every document of the set: no step bar, one View progress, nothing cut, at 1440, 390 and 360, in English and Arabic, as each role', async ({ page }) => {
  const DOCS = (): [string, string, string][] => [['quotation', 'quote', quote.id], ['order', 'so', so.id], ['invoice', 'invoice', inv.id], ['credit-note', 'srn', cn.id], ['purchase-order', 'po', po.id], ['bill', 'bill', bill.id], ['supplier-payment', 'payment', pay.id]]
  for (const [who, pw, of] of [['layla', undefined, DOCS()], ['arjun', undefined, DOCS().filter(d => d[0] !== 'quotation')], ['aisha', undefined, DOCS().slice(0, 4)], [KEEPER, KPW, DOCS().filter(d => ['order', 'purchase-order'].includes(d[0]))]] as [string, string | undefined, [string, string, string][]][]) {
    await signIn(page, who, pw)
    for (const [size, name] of who === 'layla' ? [[DESK, '1440'], [PHONE, '390'], [SMALL, '360']] as const : [[DESK, '1440'], [PHONE, '390']] as const) {
      await page.setViewportSize(size)
      for (const [what, kind, id] of of) {
        await open(page, kind, id); await expect.soft(drawer(page).getByText('View progress'), `${who} ${what} ${name}`).toHaveCount(1)
        await shot(page, `10-${who.split('.')[0]}-${what}-${name}`); expect.soft(await wrong(page), `${who} ${what} ${name}`).toEqual([])
      }
    }
    await page.setViewportSize(DESK)
  }
  await signIn(page, 'layla'); await page.getByTestId('lang-toggle').click(); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl'); await page.setViewportSize(PHONE)
  for (const [what, kind, id] of DOCS()) { await open(page, kind, id); await shot(page, `11-arabic-${what}`); expect.soft(await wrong(page), `Arabic ${what}`).toEqual([])
    // the two links stand apart, Linked documents first
    const l = await page.locator('.chain-links .ld-open').evaluateAll(b => b.map(x => x.getBoundingClientRect()).map(r => [r.left, r.right])); if (l.length === 2) expect.soft(l[0][0] - l[1][1], `Arabic ${what}: gap between the links`).toBeGreaterThan(8) }
})

/* 28 Dec: on a small phone the steps above a saved document left it 32px to scroll in, and Delete lay over the last of them.
   The whole panel scrolls now: the title stays, the document has the screen to itself, and Delete comes at its end. */
test('phone: every saved document can be read to its end, with Delete after it, at 360 and 390, in English and Arabic, as each role', async ({ page }) => {
  test.setTimeout(300_000)
  const cid = cust.id, sku = SKU
  await signIn(page, 'layla')
  await post(page, '/enquiries', { customerId: cid, source: 'Email', subject: 'Phone check', wh: WH, lines: [{ sku, qty: '2' }] })
  await post(page, '/transfers', { fromWh: WH, toWh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: '2' }] })
  await post(page, '/customer-receipts', { customerId: 'c1', date: today(), branchId: 'BR-DXB', bankAccount: '1110', amount: '25', allocations: [] })
  const read = async (what: string) => {
    const d = drawer(page), scroller = await d.evaluate(e => e.scrollHeight > e.clientHeight + 1 && getComputedStyle(e).overflowY === 'auto')
    const saved = await d.locator(':scope > .drawer-next').count()
    expect.soft(await wrong(page), what).toEqual([])
    if (!saved) return
    // a short document fits as it is; a longer one scrolls as a whole, down to its last line
    if (scroller) await d.evaluate(e => { e.scrollTop = e.scrollHeight }); await page.waitForTimeout(100)
    const m = await d.evaluate(e => { const r = (s: string) => e.querySelector(':scope > ' + s)?.getBoundingClientRect(), b = r('.drawer-body')!, h = r('.drawer-head')!, f = r('.drawer-foot:not(.drawer-next)'); return { head: h.top, seen: Math.min(b.bottom, innerHeight) - Math.max(b.top, h.bottom), foot: f && f.height > 0 ? [f.top - b.bottom, f.bottom] : null, h: innerHeight } })
    expect.soft(Math.abs(m.head), `${what}: the title stays on top`).toBeLessThan(2)
    if (scroller) expect.soft(m.seen, `${what}: room for the document`).toBeGreaterThan(m.h * 0.4)
    if (m.foot) { expect.soft(m.foot[0], `${what}: Delete comes after the document`).toBeGreaterThan(-2); expect.soft(m.foot[1], `${what}: Delete is on the screen at the end`).toBeLessThan(m.h + 2) }
    expect.soft(await wrong(page), `${what}, at its end`).toEqual([])
  }
  const LISTS = ['sales/enquiries', 'sales/quotations', 'sales/orders', 'sales/delivery-notes', 'sales/invoices', 'sales/returns', 'procurement/orders', 'procurement/receipts', 'finance/bills', 'finance/receipts', 'finance/supplier-payments', 'inventory/transfers']
  const opened: string[] = []
  for (const [who, size, ar] of [['layla', SMALL, false], ['layla', PHONE, false], ['layla', SMALL, true], ['aisha', SMALL, false], ['arjun', SMALL, false], ['yousuf', SMALL, false]] as const) {
    await signIn(page, who); await page.setViewportSize(DESK); await go(page, '/#/home')
    if (((await page.locator('html').getAttribute('dir')) === 'rtl') !== ar) await page.getByTestId('lang-toggle').click()
    await page.setViewportSize(size)
    for (const route of LISTS) {
      await page.goto('about:blank'); await page.goto(`/#/${route}`); await expect(page.getByTestId('user-menu').or(page.locator('main')).first()).toBeVisible({ timeout: 20_000 })
      const row = page.locator('main tbody tr[tabindex], main tbody tr.row-link, main tbody tr:has(.row-key-act)').first()
      if (!await row.isVisible({ timeout: 2500 }).catch(() => false)) { await page.waitForTimeout(700); if (!await row.isVisible().catch(() => false)) continue }
      await row.click(); if (!await drawer(page).waitFor({ timeout: 4000 }).then(() => true, () => false)) continue
      await page.waitForTimeout(500)
      const name = `12-phone-${who}-${route.replace('/', '-')}-${size.width}${ar ? '-ar' : ''}`
      opened.push(name); await shot(page, name); await read(name); await shot(page, `${name}-end`)
    }
  }
  console.log(`opened ${opened.length}: ${opened.join(' ')}`)
  expect(opened.filter(o => o.includes('layla') && o.endsWith('360')).length, 'documents opened by the Owner').toBeGreaterThan(10)
})

test('the storekeeper opens the delivery note and the receipt; HR opens none of it', async ({ page }) => {
  await signIn(page, KEEPER, KPW); await openRow(page, '/#/sales/delivery-notes', dn.docNo); await expect(drawer(page).getByTestId('dn-progress')).toBeVisible(); expect.soft(await wrong(page)).toEqual([]); await shot(page, '12-storekeeper-delivery-note')
  await openRow(page, '/#/procurement/receipts', grn.docNo); await expect(drawer(page).getByText('View progress')).toHaveCount(1); await shot(page, '12-storekeeper-receipt')
  await signIn(page, 'mariam')
  for (const u of [`/item-batches?sku=${SKU}`, `/sales-orders/${so.id}`, '/purchase-bills']) expect((await page.request.get('/api' + u)).status(), u).toBe(403)
  expect(await get(page, '/auth/me').catch(() => null)).toBeTruthy()
})
