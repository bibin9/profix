/* Client, 26 Dec: "turn the item tables on purchase returns, credit notes, stock entries and landed costs into cards on phones,
   like the other documents"; "don't congested in phones"; "keep it unique for all". On a phone every document's lines read as
   one card a line, each figure under its column's name, and nothing slides sideways; a computer keeps the table. */
import { test, expect, type Page } from '@playwright/test'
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
const openPanel = async (page: Page, kind: string, id: string) => { await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind, id }))}#/home`); await ready(page); await expect(drawer(page)).toBeVisible(); await expect(drawer(page).locator('table.dt').first()).toBeVisible() }

/** what is wrong with the item lists in the open panel on a phone: a list still a table, words cut, off the screen or on each other */
const wrong = (page: Page) => drawer(page).evaluate(el => {
  const bad: string[] = []
  const shown = (x: Element) => { const r = x.getBoundingClientRect(); return r.width > 2 && r.height > 2 }
  for (const t of el.querySelectorAll<HTMLElement>('table.dt')) {
    if (!shown(t) || t.closest('details:not([open])')) continue
    const name = [...t.querySelectorAll('thead th')].map(x => x.textContent).join(' | ') || t.dataset.testid || 'list'
    if (t.scrollWidth > t.clientWidth + 1) bad.push(`slides sideways: ${name}`)
    if (!t.classList.contains('dt-stack')) continue
    for (const td of t.querySelectorAll<HTMLElement>('tbody td, tfoot td')) {
      if (!shown(td)) continue
      const r = td.getBoundingClientRect()
      if (r.left < 0 || r.right > innerWidth) bad.push(`off the screen: ${td.textContent}`)
      if (td.scrollWidth > td.clientWidth + 1) bad.push(`cut: ${td.textContent}`)
      if (td !== td.parentElement!.firstElementChild && !td.dataset.stackLabel && td.textContent && !td.querySelector('button')) bad.push(`no name beside: ${td.textContent}`)
    }
  }
  if (el.scrollWidth > el.clientWidth + 1) bad.push('the panel slides sideways')
  return bad
})

const seed = async (page: Page) => {
  const day = today(), long = 'Al Noor International Building Materials and Electrical Supplies Trading'
  const c = await post(page, '/customers', { name: `${long} ${uniq()}`, phone: '+971 4 555 0190', city: 'Dubai', creditDays: 30, creditLimit: '0' })
  const s = await post(page, '/suppliers', { name: `Item Cards Supplies ${uniq()}`, phone: '+971 4 555 0191', city: 'Dubai', creditDays: 30 })
  const items = (((await get(page, '/items')).rows ?? await get(page, '/items')) as Row[]).filter(i => i.sku !== 'LED-12' && i.kind !== 'service' && !i.batch && !i.serial && !i.isKit && i.stock !== false)
  const second = items.find(i => /^(CBL|BRK|SW|PVC|DRL)/.test(i.sku))?.sku ?? 'LED-12'
  const lines = [{ sku: 'LED-12', qty: '12', unitPrice: '1240.75' }, ...(second === 'LED-12' ? [] : [{ sku: second, qty: '20', unitPrice: '40' }])]
  const buy = async (wh: string) => {
    const po = await post(page, '/purchase-orders', { supplierId: s.id, wh, date: day, expectedDate: day, lines }); if (po.status === 'draft') await post(page, `/purchase-orders/${po.id}/confirm`)
    await post(page, `/purchase-orders/${po.id}/receive`, { date: day, lines: lines.map((_, i) => ({ lineNo: i + 1, qty: '8' })) })
    const g = await get(page, '/goods-receipts'), all = (Array.isArray(g) ? g : g.rows) as Row[]
    return { po, g: all.find(x => x.poId === po.id)! }
  }
  const dxb = await buy(WH), shj = await buy('WH-SHJ')
  // every test sells from the same shelf: enough comes in first
  await post(page, '/adjustments', { wh: WH, reason: 'found', lines: lines.map(l => ({ sku: l.sku, qty: 40 })) })
  const o = await post(page, '/sales-orders', { customerId: c.id, wh: WH, date: day, lines }); await post(page, `/sales-orders/${o.id}/confirm`)
  await post(page, `/sales-orders/${o.id}/deliver`, { date: day }); const v = await post(page, `/sales-orders/${o.id}/invoice`, { date: day })
  const prn = await post(page, '/purchase-returns', { poId: dxb.po.id, date: day, reason: 'Damaged in transit', lines: lines.map((_, i) => ({ lineNo: i + 1, qty: '1' })) })
  const lcv = await post(page, '/landed-costs', { receiptId: dxb.g.id, supplierId: 's3', supplierInvoiceNo: `FR-${uniq()}`, date: day, charges: [{ label: 'Sea freight, Jebel Ali to the Dubai main warehouse', amount: '1250' }, { label: 'Customs duty', amount: '433.33' }] })
  const ste = await post(page, '/adjustments', { wh: WH, reason: 'found', lines: lines.map(l => ({ sku: l.sku, qty: 3 })) })
  const steShj = await post(page, '/adjustments', { wh: 'WH-SHJ', reason: 'found', lines: [{ sku: 'LED-12', qty: 2 }] })
  const cn = await post(page, '/credit-notes', { customerId: c.id, wh: WH, date: day, reason: 'Damaged in transit', lines: lines.map(l => ({ sku: l.sku, qty: '1', unitPrice: l.unitPrice })) })
  const claim = await post(page, '/expense-claims', { empId: 'e5', lines: [{ account: '6200', description: 'Taxi to customs and back with the shipping papers', amount: '85', withVat: true }] })
  const deal = await post(page, '/deals', { title: 'Lighting for the new showroom', customerId: c.id, expectedClose: day, wh: WH, branchId: 'BR-DXB', lines })
  const lead = await post(page, '/leads', { name: 'Rana Haddad', company: 'Gulf Fit-out', email: `rana.${uniq()}@gulffit.example`, source: 'Website', items: lines.map(l => ({ sku: l.sku, qty: 25, note: 'Wants a sample first, then the whole floor' })) })
  const prj = await post(page, '/projects', { name: `Shop refit ${uniq()}`, customerId: c.id, branchId: 'BR-DXB', start: day, end: day, billing: 'fixed', contractValue: '10000', budgetCost: '6000', rate: '0' })
  await post(page, `/projects/${prj.id}/tasks`, { title: 'Fix the ceiling panels on the ground floor', empId: 'e5', due: day, estHours: '12' })
  const so2 = await post(page, '/sales-orders', { customerId: c.id, wh: WH, date: day, lines }); await post(page, `/sales-orders/${so2.id}/confirm`)
  await post(page, '/rfqs', { wh: WH, supplierIds: [s.id, 's3'], soId: so2.id, lines: [{ sku: 'LED-12', qty: 3 }] })
  const q1 = await post(page, '/quotations', { customerId: c.id, branchId: 'BR-DXB', wh: WH, lines }); await post(page, `/quotations/${q1.id}/sent`, { via: 'hand' })
  const q2 = await post(page, '/quotations', { customerId: c.id, branchId: 'BR-DXB', wh: WH, lines, revises: q1.id })
  return { v, o, po: dxb.po, prn, lcv, ste, steShj, cn, claim, deal, lead, prj, so2, q2 }
}
type Seed = Awaited<ReturnType<typeof seed>>
const docs = (x: Seed) => [['purchase-return', 'prn', x.prn.id], ['credit-note', 'srn', x.cn.id], ['stock-entry', 'ste', x.ste.id], ['landed-cost', 'lcv', x.lcv.id], ['expense-claim', 'claim', x.claim.id], ['order', 'so', x.o.id], ['purchase-order', 'po', x.po.id], ['invoice', 'invoice', x.v.id],
  ['deal', 'deal', x.deal.id], ['lead', 'lead', x.lead.id], ['project', 'project', x.prj.id], ['order-supplier-quotes', 'so', x.so2.id], ['quotation-versions', 'quote', x.q2.id]] as [string, string, string][]
const shoot = async (page: Page, name: string) => {
  if (!SHOTS) return
  // the list this document was changed for, where it is not the first
  const own = drawer(page).locator('[data-testid="so-rfqs"], [data-testid="quote-versions"], [data-testid="prj-tasks"], [data-testid="lead-products"]')
  await (await own.count() ? own.first() : drawer(page).locator('table.dt').first()).evaluate(t => t.scrollIntoView({ block: 'center' })); await page.waitForTimeout(350)
  await page.screenshot({ path: `${SHOTS}/${name}.png` })
}

test('a phone shows every document\'s lines as cards, a computer as a table', async ({ browser }) => {
  test.setTimeout(400_000)
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } }), page = await ctx.newPage()
  await signIn(page, 'layla'); const x = await seed(page)
  for (const [name, kind, id] of docs(x)) {
    await openPanel(page, kind, id)
    const t = drawer(page).locator('table.dt').first()
    expect(await t.evaluate(e => getComputedStyle(e.querySelector('tbody tr')!).display), name).toBe('table-row')
    await expect(t.locator('thead')).toBeVisible()
    await shoot(page, `1440-${name}`)
  }
  for (const [width, lang] of [[390, 'en'], [360, 'en'], [390, 'ar']] as const) {
    if (lang === 'ar') { await page.setViewportSize({ width: 1440, height: 900 }); await page.goto('/'); await ready(page); await page.getByTestId('lang-toggle').click(); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl') }
    await page.setViewportSize({ width, height: 800 })
    for (const [name, kind, id] of docs(x)) {
      await openPanel(page, kind, id)
      await shoot(page, `${width}-${lang}-${name}`)
      expect.soft(await wrong(page), `${name} at ${width} ${lang}`).toEqual([])
    }
  }
  await ctx.close()
})

test('a stock count and the landed cost total read as cards too', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 } }), page = await ctx.newPage()
  await signIn(page, 'layla'); const x = await seed(page)
  await openPanel(page, 'lcv', x.lcv.id)
  const total = drawer(page).getByTestId('lcv-added-total'); await total.scrollIntoViewIfNeeded()
  await expect(total).toBeInViewport(); await expect(total).toContainText('1,683.33')
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/390-landed-total.png` })
  const count = await post(page, '/stock-counts', { wh: WH, date: today(), notes: 'Aisle 4', counts: [{ sku: 'LED-12', qty: '41' }] })
  await openPanel(page, 'ste', count.id)
  await expect(drawer(page).locator('td[data-stack-label="Counted"]')).toBeVisible()
  await expect(drawer(page).locator('td[data-stack-label="Difference"]')).toBeVisible()
  await shoot(page, '390-stock-count')
  expect(await wrong(page)).toEqual([])
  await ctx.close()
})

// each role on a phone, on the documents of its own work; the Sharjah warehouse sees its own branch's entry
const ROLES: [string, (x: Seed) => [string, string, string][]][] = [
  ['aisha', x => docs(x).filter(d => ['credit-note', 'invoice'].includes(d[0]))],
  ['arjun', x => docs(x).filter(d => ['purchase-return', 'landed-cost', 'credit-note', 'expense-claim'].includes(d[0]))],
  ['yousuf', x => [['stock-entry', 'ste', x.steShj.id]]],
  ['mariam', x => docs(x).filter(d => d[0] === 'expense-claim')],
]
test('each role reads the cards on its own documents', async ({ browser }) => {
  test.setTimeout(200_000)
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 } }), page = await ctx.newPage()
  await signIn(page, 'layla'); const x = await seed(page)
  for (const [who, own] of ROLES) {
    forgetBranches(); await signIn(page, who)
    for (const [name, kind, id] of own(x)) { await openPanel(page, kind, id); await shoot(page, `390-${who}-${name}`); expect.soft(await wrong(page), `${who} ${name}`).toEqual([]) }
  }
  await ctx.close()
})

test('the lists seen only on some documents: project materials, a return request, the landed cost preview', async ({ browser }) => {
  test.setTimeout(200_000)
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 } }), page = await ctx.newPage()
  await signIn(page, 'layla'); const x = await seed(page), day = today()
  const see = async (name: string, list: string, words: string[]) => {
    const t = drawer(page).getByTestId(list); await expect(t).toBeVisible(); await t.evaluate(e => e.scrollIntoView({ block: 'center' })); await page.waitForTimeout(350)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` })
    expect(await t.locator('tbody tr').first().evaluate(e => getComputedStyle(e).display), name).toBe('block')
    for (const w of words) await expect(t.locator(`td[data-stack-label="${w}"]`).first(), name).toBeVisible()
    expect.soft(await wrong(page), name).toEqual([])
  }
  await post(page, '/adjustments', { wh: WH, reason: 'other', purpose: 'issue', projectId: x.prj.id, lines: [{ sku: 'LED-12', qty: -3 }] })
  const publish = async (definition: object) => { const r = await page.request.put('/api/process/templates/pt-sales/draft', { data: { definition } }); expect(r.status(), await r.text()).toBe(200); await post(page, '/process/templates/pt-sales/publish', { note: 'Phone cards check' }) }
  await get(page, '/process/setup') // the first look creates the standard flows
  await publish({ steps: { sales_return_request: 'mandatory' } })
  const rr = await post(page, `/sales-invoices/${x.v.id}/credit-note`, { reason: 'Damaged in transit', lines: [{ lineNo: 1, qty: '2', returnQty: '1' }] })
  await publish({}) // the standard flow again
  for (const lang of ['en', 'ar']) {
    if (lang === 'ar') { await page.setViewportSize({ width: 1440, height: 900 }); await page.goto('/'); await ready(page); await page.getByTestId('lang-toggle').click(); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl'); await page.setViewportSize({ width: 390, height: 800 }) }
    const en = (w: string[]) => lang === 'en' ? w : []
    await openPanel(page, 'project', x.prj.id); await see(`390-${lang}-project-materials`, 'prj-materials', en(['Stock entry', 'Item', 'Qty', 'Cost']))
    await openPanel(page, 'retreq', rr.returnRequest.id); await see(`390-${lang}-return-request`, 'rr-lines', en(['Credit', 'Back into stock']))
    if (lang === 'ar') await expect(drawer(page).getByTestId('rr-lines').locator('td[data-stack-label="يعود إلى المخزون"]')).toBeVisible()
    await openPanel(page, 'po', x.po.id); await drawer(page).getByTestId('po-receive').click()
    await page.getByTestId('landed-add').click(); await page.getByTestId('landed-supplier-0').selectOption('s1'); await page.getByTestId('landed-label-0').selectOption('Freight'); await page.getByTestId('landed-amt-0').fill('1260.75')
    const row = page.getByTestId('landed-row-0'); expect(await row.evaluate(e => getComputedStyle(e).display)).toBe('grid')
    await row.evaluate(e => e.scrollIntoView({ block: 'center' })); await page.waitForTimeout(350); if (SHOTS) await page.screenshot({ path: `${SHOTS}/390-${lang}-landed-charges.png` })
    await see(`390-${lang}-landed-preview`, 'landed-preview', en(['Goods', 'Landed cost', 'Cost per unit after']))
  }
  // the landed cost's own form, and the same charge boxes as a table on a computer
  await page.goto('/#/procurement/landed-costs'); await page.reload(); await ready(page); await page.getByTestId('lcv-new').click()
  const form = page.getByTestId('lcv-charges'); await expect(form).toBeVisible(); await form.evaluate(e => e.scrollIntoView({ block: 'center' })); await page.waitForTimeout(350)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/390-ar-landed-form.png` })
  expect.soft(await wrong(page), 'landed form').toEqual([])
  await page.setViewportSize({ width: 1440, height: 900 }); await expect(form.locator('thead')).toBeVisible()
  expect(await form.locator('tbody tr').first().evaluate(e => getComputedStyle(e).display)).toBe('table-row')
  await ctx.close()
})
