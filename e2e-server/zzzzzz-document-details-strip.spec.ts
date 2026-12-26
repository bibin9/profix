/* Client, 26 Dec: "can we remove step bar and keep view progress … pls hide for now", "use those area to place the details",
   "do for all the screens". No document shows the numbered step bar; each shows its own details in that strip, in one layout,
   whole and without sliding on a phone; Linked documents and View progress stay. */
import { test, expect, type Locator, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

const PW = 'Profix-e2e-2026', WH = 'WH-DXB-MAIN'
const SHOTS = process.env.SHOTS_DIR
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const ready = (page: Page) => expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click(); await ready(page)
}
const drawer = (page: Page) => page.locator('.drawer').last()
const get = async (page: Page, path: string) => { const r = await page.request.get('/api' + path); expect(r.ok(), `${path} ${await r.text()}`).toBeTruthy(); return r.json() as Promise<any> } // eslint-disable-line @typescript-eslint/no-explicit-any
const post = async (page: Page, path: string, data: object = {}) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), `${path} ${await r.text()}`).toBe(200); return r.json() as Promise<Row> }
const today = () => new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
const uniq = () => `${Date.now() % 1000000}${Math.floor(Math.random() * 90 + 10)}`
const openRow = async (page: Page, url: string, no: string) => {
  await page.goto(url); await page.reload(); await ready(page)
  const b = page.getByTestId('branch-select')
  if (await b.isVisible().catch(() => false)) {
    const o = await b.locator('option').evaluateAll(x => x.map(y => ({ v: (y as HTMLOptionElement).value, t: y.textContent ?? '' })))
    await b.selectOption(o.find(x => x.v === 'all')?.v ?? o.find(x => /Dubai/.test(x.t))!.v)
  }
  const f = page.getByPlaceholder(/Filter this list|Search|Filter|تصفية|بحث/).first()
  if (await f.isVisible().catch(() => false)) await f.fill(no)
  await page.getByRole('row', { name: new RegExp(no) }).first().locator('td').first().click()
  await expect(drawer(page)).toContainText(no)
}
/** what is wrong with the strip: words off the screen, cut short, or on top of each other */
const cramped = (strip: Locator) => strip.evaluate(el => {
  const bad: string[] = [], cells = [...el.querySelectorAll<HTMLElement>('.doc-facts > div, .ld-open')].map(x => ({ x, r: x.getBoundingClientRect() }))
  if (el.scrollWidth > el.clientWidth + 1) bad.push('slides sideways')
  for (const { x, r } of cells) { if (r.left < 0 || r.right > innerWidth) bad.push(`off the screen: ${x.textContent}`); if (x.scrollWidth > x.clientWidth + 1 && getComputedStyle(x).display !== 'inline') bad.push(`cut: ${x.textContent}`) }
  for (const a of cells) for (const b of cells) if (a !== b && a.r.left < b.r.right - 1 && b.r.left < a.r.right - 1 && a.r.top < b.r.bottom - 1 && b.r.top < a.r.bottom - 1) bad.push(`${a.x.textContent} on ${b.x.textContent}`)
  return bad
})
const seed = async (page: Page) => {
  const c = await post(page, '/customers', { name: `Details Strip Trading ${uniq()}`, phone: '+971 4 555 0190', city: 'Dubai', creditDays: 30, creditLimit: '0' })
  const s = await post(page, '/suppliers', { name: `Details Strip Supplies ${uniq()}`, phone: '+971 4 555 0191', city: 'Dubai', creditDays: 30 })
  const line = [{ sku: 'LED-12', qty: '10', unitPrice: '40' }]
  const q = await post(page, '/quotations', { customerId: c.id, branchId: 'BR-DXB', wh: WH, lines: line })
  const o = await post(page, '/sales-orders', { customerId: c.id, wh: WH, date: today(), customerRef: 'LPO-7781', lines: line }); await post(page, `/sales-orders/${o.id}/confirm`)
  await post(page, `/sales-orders/${o.id}/deliver`, { date: today() }); const v = await post(page, `/sales-orders/${o.id}/invoice`, { date: today() })
  const po = await post(page, '/purchase-orders', { supplierId: s.id, wh: WH, date: today(), expectedDate: today(), lines: line }); if (po.status === 'draft') await post(page, `/purchase-orders/${po.id}/confirm`)
  await post(page, `/purchase-orders/${po.id}/receive`, { date: today(), lines: [{ lineNo: 1, qty: '4' }] })
  await post(page, '/purchase-bills', { supplierId: s.id, supplierInvoiceNo: `ST-${uniq()}`, poId: po.id, lines: [{ poLineNo: 1, qty: '3' }] })
  const tr = await post(page, '/transfers', { fromWh: WH, toWh: 'WH-SHJ', notes: 'Stock for the Sharjah counter', lines: [{ sku: 'LED-12', qty: 1 }] })
  const shj = await post(page, '/purchase-orders', { supplierId: s.id, wh: 'WH-SHJ', date: today(), expectedDate: today(), lines: line }); if (shj.status === 'draft') await post(page, `/purchase-orders/${shj.id}/confirm`)
  await post(page, `/purchase-orders/${shj.id}/receive`, { date: today(), lines: [{ lineNo: 1, qty: '4' }] })
  const newest = async (path: string) => { const r = await get(page, path); return ((Array.isArray(r) ? r : r.rows) as Row[]).sort((a, b) => String(b.docNo).localeCompare(String(a.docNo)))[0]! }
  // each branch numbers its own receipts: the Dubai one is on the Dubai order, the Sharjah one on the Sharjah order
  const grns = (await get(page, '/goods-receipts')) as Row[] | { rows: Row[] }, all = Array.isArray(grns) ? grns : grns.rows
  const of = (p: Row) => all.find(x => x.poId === p.id)!
  return { c, s, q, o, v, po, g: of(po), b: await newest(`/purchase-bills?supplierId=${s.id}`), tr, shj, gs: of(shj) }
}
type Seed = Awaited<ReturnType<typeof seed>>
const docs = (x: Seed) => [
  ['quotation', '/#/sales/quotations', x.q.docNo, ['Issued', 'Expiry date', 'Total incl. VAT']],
  ['order', '/#/sales/orders', x.o.docNo, ['Order date', 'Warehouse', 'Customer LPO no.', 'LPO-7781']],
  ['invoice', '/#/sales/invoices', x.v.docNo, ['Invoice date', 'Due date', 'Balance due', x.o.docNo]],
  ['purchase-order', '/#/procurement/orders', x.po.docNo, ['Order date', 'Expected', '4 of 10 units received', x.b.docNo, 'more to bill']],
  ['receipt', '/#/procurement/receipts', x.g.docNo, ['Received on', 'Warehouse', x.po.docNo]],
  ['bill', '/#/finance/bills', x.b.docNo, ['Supplier invoice number', 'Bill date', 'Balance', x.po.docNo]],
  ['transfer', '/#/inventory/transfers', x.tr.docNo, ['Created', 'Units', 'Stock for the Sharjah counter']],
] as [string, string, string, string[]][]
const check = async (page: Page, name: string, words: string[], shot: string) => {
  const dr = drawer(page), strip = dr.locator('.drawer-strip')
  await expect(dr.getByTestId('doc-steps')).toHaveCount(0)
  await expect(strip.getByTestId('doc-facts')).toHaveCount(1)
  for (const w of words) await expect(strip, name).toContainText(w)
  await expect(strip.locator('[data-testid$="-progress"].ld-open')).toBeVisible()
  if (name !== 'transfer') await expect(strip.locator('[data-testid$="-linked"]')).toBeVisible()
  await page.waitForTimeout(250)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${shot}-${name}.png` })
  expect(await cramped(strip), `${name} ${shot}`).toEqual([])
}

for (const [width, lang] of [[1440, 'en'], [390, 'en'], [360, 'en'], [390, 'ar']] as const) test(`every document shows its details and no step bar at ${width} px (${lang})`, async ({ browser }) => {
  test.setTimeout(150_000)
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } }), page = await ctx.newPage()
  await signIn(page, 'layla'); const x = await seed(page)
  if (lang === 'ar') { await page.getByTestId('lang-toggle').click(); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl') }
  await page.setViewportSize({ width, height: width > 600 ? 900 : 800 })
  for (const [name, url, no, words] of docs(x)) { await openRow(page, url, no); await check(page, name, lang === 'ar' ? [] : words, `${width}-${lang}`) }
  await ctx.close()
})

// each role opens the documents of its own work
const ROLES: [string, string[]][] = [['aisha', ['quotation', 'order', 'invoice']], ['yousuf', ['purchase-order', 'receipt', 'transfer']], ['arjun', ['invoice', 'bill']]]
test('each role sees the same strip on the documents it works on', async ({ browser }) => {
  test.setTimeout(150_000)
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } }), page = await ctx.newPage()
  await signIn(page, 'layla'); const x = await seed(page)
  for (const [who, names] of ROLES) {
    forgetBranches(); await signIn(page, who)
    // the Sharjah warehouse works on its own branch's order and receipt
    const own = who === 'yousuf' ? { ...x, po: x.shj, g: x.gs } : x
    for (const [name, url, no, w] of docs(own).filter(d => names.includes(d[0]))) { const words = who === 'yousuf' ? w.filter(y => !/^BILL|more to bill/.test(y)) : w; await openRow(page, url, no); await check(page, name, words, `role-${who}`) }
  }
  await ctx.close()
})

test('Linked documents and View progress still open from the strip', async ({ page }) => {
  await signIn(page, 'layla'); const x = await seed(page)
  await openRow(page, '/#/sales/invoices', x.v.docNo)
  const strip = drawer(page).locator('.drawer-strip')
  await strip.locator('[data-testid$="-linked"]').click(); await expect(page.getByTestId('linked-docs')).toContainText(x.o.docNo)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/linked-documents.png` })
  await page.keyboard.press('Escape')
  await strip.locator('[data-testid$="-progress"].ld-open').click(); await expect(page.getByTestId('lp-head')).toBeVisible()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/view-progress.png` })
})

/** a record's own address opens its panel (src/lib/panelLink.ts) */
const openPanel = async (page: Page, kind: string, id: string) => { await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind, id }))}#/home`); await ready(page); await expect(drawer(page)).toBeVisible() }
const rest = async (page: Page, x: Seed) => {
  const line = [{ sku: 'LED-12', qty: '2', unitPrice: '40' }], day = today()
  const due = async (qty: string) => { const o = await post(page, '/sales-orders', { customerId: x.c.id, wh: WH, date: day, lines: [{ ...line[0], qty }] }); await post(page, `/sales-orders/${o.id}/confirm`); await post(page, `/sales-orders/${o.id}/deliver`, { date: day }); return post(page, `/sales-orders/${o.id}/invoice`, { date: day }) }
  const e = await post(page, '/enquiries', { customerId: x.c.id, subject: 'LED panels for a fit-out', wh: WH, lines: [{ sku: 'LED-12', qty: 5 }] })
  const mr = await post(page, '/material-requests', { wh: WH, neededBy: day, purpose: 'Counter stock for the weekend', lines: [{ sku: 'LED-12', qty: 1 }] })
  const rfq = await post(page, '/rfqs', { wh: WH, supplierIds: [x.s.id, 's3'], lines: [{ sku: 'LED-12', qty: 3 }] })
  const prn = await post(page, '/purchase-returns', { poId: x.po.id, date: day, reason: 'Damaged in transit', lines: [{ lineNo: 1, qty: '1' }] })
  const lcv = await post(page, '/landed-costs', { receiptId: x.g.id, supplierId: 's3', supplierInvoiceNo: `FR-${uniq()}`, date: day, charges: [{ label: 'Freight', amount: '50' }] })
  const ste = await post(page, '/adjustments', { wh: WH, reason: 'found', lines: [{ sku: 'LED-12', qty: 1 }] })
  const rv = await post(page, '/customer-receipts', { customerId: x.c.id, date: day, bankAccount: '1110', amount: '100', reference: 'TT-4471', branchId: 'BR-DXB', allocations: [{ invoiceId: x.v.id, amount: '100' }] })
  const pv = await post(page, '/supplier-payments', { supplierId: x.s.id, amount: '20', bankAccount: '1110', date: day, allocations: [{ billId: x.b.id, amount: '20' }] })
  const jv = await post(page, '/journals', { narration: 'Office cleaning accrual', branchId: 'BR-DXB', date: day, lines: [{ account: '6300', debit: '10' }, { account: '1110', credit: '10' }] })
  const v2 = await due('2'), pdc = await post(page, '/pdcs/receive', { customerId: x.c.id, chequeNo: uniq().slice(0, 6), bankName: 'Emirates NBD', chequeDate: day, amount: '50', date: day, invoiceIds: [v2.id] })
  const prj = await post(page, '/projects', { name: `Shop refit ${uniq()}`, customerId: x.c.id, branchId: 'BR-DXB', start: day, end: day, billing: 'fixed', contractValue: '10000', budgetCost: '6000', rate: '0' })
  const svc = await post(page, '/service-calls', { customerId: x.c.id, issue: 'Panel flickers', priority: 'Low' })
  const claim = await post(page, '/expense-claims', { empId: 'e5', lines: [{ account: '6200', description: 'Taxi to customs', amount: '85', withVat: false }] })
  const cn = await post(page, '/credit-notes', { customerId: x.c.id, wh: WH, date: day, reason: 'Damaged in transit', lines: [{ sku: 'LED-12', qty: '1', unitPrice: '40' }] })
  return { e, mr, rfq, prn, lcv, ste, rv, pv, jv, pdc, prj, svc, claim, cn }
}
const others = (r: Awaited<ReturnType<typeof rest>>) => [
  ['enquiry', r.e.id], ['mr', r.mr.id], ['prn', r.prn.id], ['lcv', r.lcv.id], ['ste', r.ste.id], ['payment', r.rv.id], ['payment', r.pv.id], ['journal', r.jv.sourceId],
  ['pdc', r.pdc.id], ['project', r.prj.id], ['service', r.svc.id], ['claim', r.claim.id], ['srn', r.cn.id]] as [string, string][]
test('every other document has the same strip, on a computer and a phone', async ({ browser }) => {
  test.setTimeout(400_000)
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } }), page = await ctx.newPage()
  await signIn(page, 'layla'); const x = await seed(page), list = others(await rest(page, x))
  await post(page, '/posting-drafts', { docType: 'journal', path: '/journals', payload: { date: today(), narration: 'Rent draft', branchId: 'BR-DXB', lines: [{ account: '6100', debit: '10', credit: '0' }, { account: '2300', debit: '0', credit: '10' }] }, form: {}, summary: { party: '', amount: '10', date: null, text: 'Rent draft' } })
  const look = async (name: string, width: number) => {
    const strip = drawer(page).locator('.drawer-strip')
    if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${width}-en-${name}.png` }) }
    await expect.soft(drawer(page).getByTestId('doc-steps'), name).toHaveCount(0)
    await expect.soft(strip.getByTestId('doc-facts'), name).toHaveCount(1)
    if (await strip.getByTestId('doc-facts').count()) expect.soft(await cramped(strip), `${name} at ${width}`).toEqual([])
  }
  for (const [width, height] of [[1440, 900], [390, 800]] as const) {
    await page.setViewportSize({ width, height })
    for (const [i, [kind, id]] of list.entries()) {
      await openPanel(page, kind, id)
      await look(`${i + 10}-${kind}`, width)
      // the deposit the credit note left with the customer opens from the note's own list
      if (kind === 'srn') { await drawer(page).getByRole('button', { name: /^CADV-/ }).first().click(); await expect(drawer(page).locator('h2').first()).toContainText('CADV-'); await look('deposit', width) }
    }
    // a request for quotation opens on its own page, in the same layout
    await page.goto('/#/procurement/rfqs'); await page.reload(); await ready(page)
    await page.getByRole('row', { name: /RFQ-/ }).first().locator('td').first().click()
    const rfq = page.getByTestId('rfq-panel'); await expect(rfq.getByTestId('doc-facts')).toContainText('Quotes due')
    if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}/${width}-en-rfq.png` }) }
    expect(await cramped(rfq), `rfq at ${width}`).toEqual([])
    // the ones opened from their list: a delivery note and a saved draft
    for (const [name, url, row, tab] of [['delivery-note', '/#/sales/delivery-notes', x.c.name, ''], ['draft', '/#/finance/journal', 'Rent draft', 'tab-draft']] as string[][]) {
      await page.goto('/' + url!.slice(1)); await page.reload(); await ready(page)
      if (tab) await page.getByTestId(tab).click()
      await page.getByRole('row', { name: new RegExp(row!) }).first().locator('td').first().click(); await expect(drawer(page)).toBeVisible()
      await look(name!, width)
    }
  }
  await ctx.close()
})
