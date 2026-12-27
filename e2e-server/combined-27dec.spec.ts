import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { KEEPER, KPW, drawer, get, list, makeKeeper, openRow, post, shot, signIn, today, uniq, type Row } from './acceptance-helpers'
import { fullDetails } from './party-helpers'

/* Combined regression of the 27 Dec releases (PR 211 to 221), taken together: goods received, charged by two landed-cost
   suppliers, sold, invoiced from the order and corrected with Edit; then the same documents at the largest text and in the
   Classic look, on a computer and a phone, as each role; the lists they stand in; and the popups that receive and deliver. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ mode: 'default', timeout: 240_000 })
test.beforeEach(async ({ page }) => { forgetBranches(); page.on('pageerror', e => { throw e }) })
const n = uniq(), SKU = `CD-${n}`, WH = 'WH-DXB-MAIN', PHONE = { width: 390, height: 844 }, DESK = { width: 1440, height: 900 }
let sup: Row, cust: Row, po: Row, grn: Row, so: Row, inv: Row, free: Row, rcpt: Row, vouchers: Row[], chargeBill: Row
const party = (extra: Row = {}) => ({ ...fullDetails(), country: 'AE', vatStatus: 'registered', vatTreatment: 'standard', tradeLicenceExpiry: '2099-06-30', creditLimit: '0', creditDays: 30, ...extra })
const open = async (page: Page, kind: string, id: string) => { await page.goto('about:blank'); await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind, id }))}#/home`); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }); await expect(drawer(page).locator('h2').first()).toBeVisible({ timeout: 20_000 }); await page.waitForLoadState('networkidle').catch(() => {}) }
const prefs = (page: Page, p: Row) => page.evaluate(x => localStorage.setItem('qanat.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('qanat.prefs') || '{}'), ...x })), p)
/** What does not fit: sideways slides, buttons cut, off the screen or on each other, an Edit or Delete outside its place,
    a table outside its card or under the side cards, and the words of a picker or an explanation cut short. */
const wrong = (page: Page) => page.evaluate(() => {
  const bad: string[] = [], PARTS = '.modal-actions, .modal-body, .drawer-foot, .drawer-strip, .drawer-body, .drawer-head'
  const shown = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2 && getComputedStyle(e).visibility !== 'hidden' }
  if (document.documentElement.scrollWidth > innerWidth + 1) bad.push('the page slides sideways')
  const el = [...document.querySelectorAll('.modal, .drawer')].filter(shown).at(-1); if (!el) return bad
  if (el.scrollWidth > el.clientWidth + 1) bad.push('the panel slides sideways')
  const btns = [...el.querySelectorAll<HTMLElement>('.btn, .ed-slots button, .drawer-foot button, .drawer-head button')].filter(shown)
  for (const [i, a] of btns.entries()) { const r = a.getBoundingClientRect(), t = (a.textContent || a.getAttribute('aria-label') || '').trim()
    if (r.left < -1 || r.right > innerWidth + 1) bad.push(`off the screen: ${t}`)
    if (a.scrollWidth > a.clientWidth + 2) bad.push(`cut: ${t}`)
    if (/^(Edit|Delete)$/.test(t) && !a.closest('.ed-slots, td, .modal-actions')) bad.push(`out of its place: ${t}`)
    for (const b of btns.slice(i + 1)) { const q = b.getBoundingClientRect()
      if (!a.contains(b) && a.closest(PARTS) === b.closest(PARTS) && r.left < q.right - 2 && q.left < r.right - 2 && r.top < q.bottom - 2 && q.top < r.bottom - 2) bad.push(`${t} lies over ${b.textContent}`) } }
  for (const t of [...el.querySelectorAll('table.dt')].filter(shown)) { const box = t.closest('.paper, .doc-main > *, section.card') ?? el, r = t.getBoundingClientRect(), q = box.getBoundingClientRect()
    const slides = [t, t.parentElement!].some(x => ['auto', 'scroll'].includes(getComputedStyle(x).overflowX))
    if (!slides && (r.right > q.right + 1 || r.left < q.left - 1)) bad.push(`table wider than its card by ${Math.round(Math.max(r.right - q.right, q.left - r.left))}px: ${t.textContent!.slice(0, 40)}`) }
  const pen = document.createElement('canvas').getContext('2d')!
  for (const x of [...el.querySelectorAll<HTMLSelectElement>('.att-kind, .fx-pick select')].filter(shown)) { const c = getComputedStyle(x); pen.font = c.font; const words = x.selectedOptions[0]?.text ?? ''
    const over = pen.measureText(words).width - (x.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight) - (c.appearance === 'none' ? 0 : 16)); if (over > 1) bad.push(`cut: ${words} (${Math.round(over)}px)`) }
  for (const x of [...el.querySelectorAll<HTMLElement>('.sub-explain')].filter(shown)) if (x.scrollWidth > x.clientWidth + 1) bad.push(`cut: ${x.textContent}`)
  return [...new Set(bad)]
})
const docs = (): [string, string, string][] => [['purchase-order', 'po', po.id], ['goods-receipt', 'grn', grn.id], ['landed-voucher', 'lcv', vouchers[0]!.id], ['charge-bill', 'bill', chargeBill.id], ['order', 'so', so.id], ['invoice', 'invoice', inv.id], ['receipt', 'payment', rcpt.id]]
const order = async (page: Page, supplierId: string, qty: string, received: string) => {
  const p = await post(page, '/purchase-orders', { supplierId, wh: WH, date: today(), lines: [{ sku: SKU, qty, unitPrice: '30' }] }); if (p.status === 'draft') await post(page, `/purchase-orders/${p.id}/confirm`)
  return { p, receipt: (await post(page, `/purchase-orders/${p.id}/receive`, { date: today(), lines: [{ lineNo: 1, qty: received }] })).receipt as Row }
}

test.beforeAll(async ({ browser }) => {
  await makeKeeper(browser)
  const page = await browser.newPage(); await signIn(page, 'layla')
  await post(page, '/items', { sku: SKU, name: `Track light 30W ${n}`, brand: 'Osram', description: 'Track light', uom: 'PCS', salePrice: '100', stdCost: '30' })
  sup = await post(page, '/suppliers', party({ name: `Gulf Track Lighting Supplies ${n}` })); cust = await post(page, '/customers', party({ name: `Creek Heights Interiors and Fit-out Contracting ${n}` }))
  const made = await order(page, sup.id, '20', '12'); po = made.p; grn = made.receipt
  await page.close()
})

test('the storekeeper adds landed cost from two suppliers on a phone; the receipt then says why it has no Edit', async ({ page }) => {
  await signIn(page, 'layla'); await open(page, 'grn', grn.id)
  await expect(page.getByTestId('posted-amend')).toBeVisible(); await shot(page, '01-receipt-before')
  await page.setViewportSize(PHONE); await signIn(page, KEEPER, KPW)
  await page.goto('/#/procurement/landed-costs'); await page.reload(); await page.getByTestId('lcv-new').click()
  await page.getByTestId('lcv-receipt').selectOption(grn.docNo)
  await page.getByTestId('lcv-supplier-0').selectOption('s1'); await page.getByTestId('lcv-inv-0').fill(`FR-${n}`); await page.getByTestId('lcv-amt-0').fill('120')
  await page.getByTestId('lcv-supplier-1').selectOption('s2'); await page.getByTestId('lcv-inv-1').fill(`CU-${n}`); await page.getByTestId('lcv-amt-1').fill('60')
  expect.soft(await wrong(page)).toEqual([]); await shot(page, '02-keeper-landed-phone')
  await page.getByTestId('lcv-save').click(); await page.getByTestId('pdraft-submit').click(); await expect(page.getByTestId('pdraft-view')).toHaveCount(0)
  await signIn(page, 'layla')
  vouchers = (await list(page, '/landed-costs')).filter(v => v.receiptId === grn.id); expect(vouchers).toHaveLength(2)
  chargeBill = (await list(page, '/purchase-bills')).find(b => b.id === vouchers[0]!.chargeBillId)!
  await page.setViewportSize(DESK); await open(page, 'grn', grn.id)
  await expect(page.getByTestId('posted-amend')).toHaveCount(0); await expect(page.getByTestId('posted-delete')).toHaveCount(0)
  await shot(page, '03-receipt-with-landed-cost')
  await open(page, 'bill', chargeBill.id); await shot(page, '04-charge-bill')
})

test('sold from the order, invoiced and corrected with Edit by Finance; the list, the search and the card agree', async ({ page }) => {
  await signIn(page, 'aisha')
  so = await post(page, '/sales-orders', { customerId: cust.id, wh: WH, date: today(), lines: [{ sku: SKU, qty: '9', unitPrice: '100' }] }); await post(page, `/sales-orders/${so.id}/confirm`)
  await signIn(page, KEEPER, KPW); await post(page, `/sales-orders/${so.id}/deliver`, { lines: [{ lineNo: 1, qty: 7 }] })
  await signIn(page, 'arjun'); const v = await post(page, `/sales-orders/${so.id}/invoice`, { date: today(), lines: [{ lineNo: 1, qty: 7 }] }); inv = v.invoice ?? v
  const before = (await list(page, '/sales-invoices')).length
  await open(page, 'invoice', inv.id); await page.getByTestId('posted-amend').click(); await page.getByTestId('posted-amend-reason').fill('Two were not billed'); await page.getByTestId('posted-amend-go').click()
  await page.getByTestId(`so-inv-qty-${SKU}`).fill('5'); await shot(page, '05-finance-edit-invoice'); expect.soft(await wrong(page)).toEqual([])
  await page.getByTestId('so-inv-edit-post').click(); await expect(page.getByTestId('so-inv-edit-post')).toHaveCount(0)
  await expect(drawer(page).locator('h2').first()).toContainText(inv.docNo); await expect(page.getByTestId('posted-amend')).toBeVisible()
  const now = await list(page, '/sales-invoices'); expect(now).toHaveLength(before); inv = now.find(i => i.docNo === inv.docNo)!; expect(Number(inv.total)).toBe(525)
  const o = (await get(page, `/sales-orders/${so.id}`)).lines[0]; expect([Number(o.toDeliver), Number(o.toInvoice)]).toEqual([2, 2])
  // the search finds the corrected invoice
  await page.goto('/#/sales/invoices'); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible()
  await page.getByTestId('global-search').fill(inv.docNo); const hit = page.locator('.search-pop').getByRole('option').filter({ hasText: inv.docNo }); await expect(hit.first()).toBeVisible(); await shot(page, '06-search-finds-it')
  await hit.first().click(); await expect(drawer(page).locator('h2').first()).toContainText(inv.docNo); await expect(drawer(page)).toContainText('525.00')
  rcpt = await post(page, '/customer-receipts', { customerId: cust.id, date: today(), bankAccount: '1110', amount: '25', allocations: [{ invoiceId: inv.id, amount: '25' }] })
  await openRow(page, '/#/sales/invoices', inv.docNo); await expect(page.getByTestId('posted-amend')).toHaveCount(0)
  await expect(page.getByTestId('posted-delete-why')).toContainText(rcpt.docNo)
  // an invoice of its own keeps Edit
  await signIn(page, 'layla'); free = await post(page, '/sales-invoices', { customerId: cust.id, wh: WH, date: today(), lines: [{ sku: SKU, qty: 1, unitPrice: '100' }] })
})

for (const [look, p] of [['largest text', { textSize: 'larger' }], ['Classic at the largest text', { look: 'classic', textSize: 'larger' }], ['Arabic at the largest text', { lang: 'ar', textSize: 'larger' }]] as [string, Row][]) test(`every document of the set in ${look}, on a computer and a phone`, async ({ page }) => {
  await signIn(page, 'layla'); await prefs(page, { look: null, lang: 'en', ...p }); const tag = look.split(' ')[0]!.toLowerCase()
  for (const [size, name] of [[DESK, '1440'], [PHONE, '390']] as const) {
    await page.setViewportSize(size)
    for (const [what, kind, id] of [...docs(), ['new-invoice', 'invoice', free.id]] as [string, string, string][]) {
      await open(page, kind, id); expect.soft(await wrong(page), `${what} ${name}`).toEqual([]); await shot(page, `10-${tag}-${what}-${name}`)
    }
    await page.getByTestId('posted-amend').click(); await expect(page.getByTestId('posted-amend-dialog')).not.toContainText(/\d{4}-\d\d-\d\d/); expect.soft(await wrong(page), `reason ${name}`).toEqual([]); await shot(page, `11-${tag}-reason-${name}`)
    await page.getByTestId('posted-amend-reason').fill('Changed'); await page.getByTestId('posted-amend-go').click(); await expect(page.getByTestId('posted-amend-go')).toHaveCount(0); await page.waitForTimeout(500)
    // the form is this invoice: its own number, and no offer to start from another order or to bill others with it
    await expect(page.getByTestId('so-kept-no')).toHaveText(free.docNo); await expect(page.getByTestId('inv-copy-so')).toHaveCount(0); await expect(page.locator('[data-testid^="pending-"]')).toHaveCount(0)
    if (p.lang === 'ar') await expect(page.locator('.paper-foot-total')).not.toContainText('Total')
    expect.soft(await wrong(page), `edit form ${name}`).toEqual([]); await shot(page, `12-${tag}-form-${name}`)
  }
})

test('the lists: one row height and nothing cut, at every text size, with these documents in them', async ({ page }) => {
  await signIn(page, 'layla')
  for (const textSize of ['smaller', undefined, 'larger']) for (const s of ['sales/invoices', 'sales/orders', 'sales/delivery-notes', 'procurement/orders', 'procurement/receipts', 'procurement/landed-costs', 'finance/bills', 'finance/receipts', 'finance/payments']) {
    await page.goto('about:blank'); await page.goto('/'); await prefs(page, { textSize: textSize ?? null }); await page.goto(`/#/${s}`); await page.reload()
    if (!(await page.locator('main table.dt tbody tr').first().waitFor({ timeout: 8000 }).then(() => true, () => false))) continue
    // only a moment to settle: now and then the browser never reports the network idle, and a wait with no limit used up the whole test
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {})
    // a long name is shown in full on two lines at the largest text (PR 212), so the rows of one line are compared
    const h = await page.locator('main table.dt').first().locator('tbody tr:not(.group-row)').evaluateAll(r => r.slice(0, 30).filter(x => ![...x.querySelectorAll('td')].some(td => {
      const words = document.createTreeWalker(td, NodeFilter.SHOW_TEXT); for (let t = words.nextNode(); t; t = words.nextNode()) { const g = document.createRange(); g.selectNodeContents(t); if (new Set([...g.getClientRects()].map(q => Math.round(q.top / 8))).size > 1) return true } return false
    })).map(x => Math.round(x.getBoundingClientRect().height))); if (!h.length) continue
    expect.soft(Math.max(...h) - Math.min(...h), `${s} ${textSize ?? 'normal'}: ${h.join(' ')}`).toBeLessThanOrEqual(2)
    if (textSize === 'larger') await shot(page, `20-list-${s.replace('/', '-')}`)
  }
})

test('by role: Sales sees no Edit on a posted invoice, the storekeeper none on a receipt, HR no documents', async ({ page }) => {
  for (const [who, pw, of] of [['aisha', undefined, docs().filter(d => ['order', 'invoice'].includes(d[0]))], [KEEPER, KPW, docs().filter(d => ['purchase-order', 'goods-receipt', 'landed-voucher', 'order'].includes(d[0]))], ['arjun', undefined, docs()]] as [string, string | undefined, [string, string, string][]][]) {
    await signIn(page, who, pw)
    for (const [size, name] of [[DESK, '1440'], [PHONE, '390']] as const) { await page.setViewportSize(size)
      for (const [what, kind, id] of of) { await open(page, kind, id); if (who !== 'arjun') await expect.soft(page.getByTestId('posted-amend'), `${who} ${what}`).toHaveCount(0)
        expect.soft(await wrong(page), `${who} ${what} ${name}`).toEqual([]); await shot(page, `30-${who.split('.')[0]}-${what}-${name}`) } }
    await page.setViewportSize(DESK)
  }
  await signIn(page, 'mariam'); for (const u of [`/sales-orders/${so.id}`, '/purchase-bills', '/landed-costs']) expect((await page.request.get('/api' + u)).status(), u).toBe(403)
  await signIn(page, 'yousuf'); expect((await page.request.get(`/api/sales-orders/${so.id}`)).status()).not.toBe(200) // Sharjah only
})

test('Edit on a receipt, a delivery note, a bill and an invoice offers only that document, not the party\'s other pending ones', async ({ page }) => {
  await signIn(page, 'layla')
  const s2 = await post(page, '/suppliers', party({ name: `Sharjah Cable Trays ${n}` })), c2 = await post(page, '/customers', party({ name: `Marina Rooftop Lights ${n}` }))
  const g = await post(page, '/goods-receipts', { supplierId: s2.id, wh: WH, deliveryNote: '', lines: [{ sku: SKU, qty: '30', unitCost: '30' }] })
  const pos: Row[] = []; for (let i = 0; i < 3; i++) pos.push((await order(page, s2.id, '5', '3')).p)
  const b = await post(page, '/purchase-bills', { supplierId: s2.id, poId: pos[0]!.id, supplierInvoiceNo: `CT-${n}`, date: today(), lines: [{ poLineNo: 1, qty: '3', unitPrice: '30' }] })
  const d = await post(page, '/delivery-notes', { customerId: c2.id, wh: WH, date: today(), vehicle: '', customerRef: '', lines: [{ sku: SKU, qty: '1', unitPrice: '100' }] })
  const v = await post(page, '/sales-invoices', { customerId: c2.id, wh: WH, date: today(), lines: [{ sku: SKU, qty: 1, unitPrice: '100' }] })
  for (let i = 0; i < 2; i++) { const o = await post(page, '/sales-orders', { customerId: c2.id, wh: WH, date: today(), lines: [{ sku: SKU, qty: '2', unitPrice: '100' }] }); await post(page, `/sales-orders/${o.id}/confirm`); await post(page, `/sales-orders/${o.id}/deliver`, { lines: [{ lineNo: 1, qty: 1 }] }) }
  const note = page.locator('[data-testid^="pending-note-"]')
  // a new document of the same party offers them; the same form opened with Edit does not
  for (const [what, reg, btn, pick, of, kind, id] of [['receipt', 'procurement/receipts', 'grn-new', 'grn-supplier', s2, 'grn', g.id], ['bill', 'finance/bills', 'bill-new', 'bill-po-supplier', s2, 'bill', b.id], ['delivery', 'sales/orders', 'dn-new', 'dn-customer', c2, 'dn', d.id], ['invoice', 'sales/invoices', 'inv-new', 'so-customer', c2, 'invoice', v.id]] as [string, string, string, string, Row, string, string][]) {
    await page.goto('about:blank'); await page.goto(`/#/${reg}`); await page.getByTestId(btn).first().click()
    const without = page.getByTestId('pick-without-btn'); await expect(page.getByTestId(pick).or(without).first()).toBeVisible(); if (await without.count()) await without.click()
    await page.getByTestId(pick).selectOption(of.id); await expect(note, `new ${what}`).toBeVisible()
    if (kind === 'dn') await openRow(page, '/#/sales/delivery-notes', d.docNo); else await open(page, kind, id) // a delivery note has no link of its own
    await page.getByTestId('posted-amend').click(); await page.getByTestId('posted-amend-reason').fill('Wrong count'); await page.getByTestId('posted-amend-go').click()
    await expect(page.getByTestId('posted-amend-go')).toHaveCount(0)
    // the delivery note opens on the order made with it
    if (kind === 'dn') await expect(drawer(page).getByLabel(`Deliver quantity for ${SKU}`).first()).toHaveValue('1'); else await expect(page.getByTestId(pick)).toHaveValue(of.id)
    await page.waitForLoadState('networkidle')
    await expect(note, `edit ${what}`).toHaveCount(0); await expect(page.getByTestId('inv-copy-so')).toHaveCount(0); expect.soft(await wrong(page), what).toEqual([]); await shot(page, `40-edit-${what}`)
  }
})

test('the popups that receive and deliver an order show every column, at both text sizes, on a computer and a phone', async ({ page }) => {
  await signIn(page, 'layla'); const { p } = await order(page, sup.id, '4', '2')
  const o = await post(page, '/sales-orders', { customerId: cust.id, wh: WH, date: today(), lines: [{ sku: SKU, qty: '1', unitPrice: '100' }] }); await post(page, `/sales-orders/${o.id}/confirm`)
  for (const textSize of [null, 'larger']) for (const [size, name] of [[DESK, '1440'], [PHONE, '390']] as const) {
    await page.setViewportSize(size); await prefs(page, { textSize })
    for (const [what, kind, id, btn] of [['receive', 'po', p.id, 'po-receive'], ['deliver', 'so', o.id, 'so-send-dn'], ['deliver-invoice', 'so', o.id, 'so-deliver']] as const) {
      await open(page, kind, id); if (!await page.getByTestId(btn).isVisible()) await page.getByTestId('drawer-foot-more').first().click(); await page.getByTestId(btn).click(); await expect(page.getByTestId('review-post')).toBeVisible()
      await shot(page, `50-${what}-${textSize ?? 'normal'}-${name}`); expect.soft(await wrong(page), `${what} ${textSize ?? 'normal'} ${name}`).toEqual([])
    }
  }
})
