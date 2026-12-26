/* Client, 26 Dec: "Yes. Pls add make it unique" and "If no steps then leave it". View progress, which ten documents had, stands on
   every other document that has steps too, in the same place with the same panel. A document that is done as soon as it is posted
   (a journal, a stock entry, a landed cost, a credit note without an invoice) has none. */
import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

test.use({ actionTimeout: 10_000 })
const PW = 'Profix-e2e-2026', WH = 'WH-DXB-MAIN'
const SHOTS = process.env.SHOTS_DIR
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const ready = (page: Page) => expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
const signIn = async (page: Page, who: string) => {
  forgetBranches(); await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click(); await ready(page)
}
const as = async (page: Page, who: string) => { await page.context().clearCookies(); expect((await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })).status()).toBe(200) }
const drawer = (page: Page) => page.locator('.drawer').last()
const post = async (page: Page, path: string, data: object = {}) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), `${path} ${await r.text()}`).toBe(200); return r.json() as Promise<Row> }
const today = () => new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
const uniq = () => `${Date.now() % 1000000}${Math.floor(Math.random() * 90 + 10)}`
const publish = async (page: Page, definition: object) => {
  await page.request.get('/api/process/setup'); const r = await page.request.put('/api/process/templates/pt-sales/draft', { data: { definition } }); expect(r.status(), await r.text()).toBe(200)
  await post(page, '/process/templates/pt-sales/publish', { note: 'View progress check' })
}
const OWNER_RULE = (gate: string) => ({ id: gate, name: `Owner approves ${gate.split('.')[0]!.replace('_', ' ')}`, gate, active: true, conditions: {}, separate: true, levels: [{ name: '', need: 'any', roles: ['owner'], users: [] }] })

const seed = async (page: Page) => {
  const day = today(), line = [{ sku: 'LED-12', qty: '6', unitPrice: '40' }]
  const c = await post(page, '/customers', { name: `Al Noor International Building Materials and Electrical Trading ${uniq()}`, phone: '+971 4 555 0190', city: 'Dubai', creditDays: 30, creditLimit: '0' })
  const s = await post(page, '/suppliers', { name: `Progress Supplies ${uniq()}`, phone: '+971 4 555 0191', city: 'Dubai', creditDays: 30 })
  await post(page, '/adjustments', { wh: WH, reason: 'found', lines: [{ sku: 'LED-12', qty: 60 }] })
  const sell = async () => { const o = await post(page, '/sales-orders', { customerId: c.id, wh: WH, date: day, lines: line }); await post(page, `/sales-orders/${o.id}/confirm`); const dn = (await post(page, `/sales-orders/${o.id}/deliver`, { date: day })).delivery as Row, v = await post(page, `/sales-orders/${o.id}/invoice`, { date: day }); return { o, dn, v: (v.invoice ?? v) as Row } }
  const buy = async (wh: string) => { const po = await post(page, '/purchase-orders', { supplierId: s.id, wh, date: day, expectedDate: day, lines: line }); if (po.status === 'draft') await post(page, `/purchase-orders/${po.id}/confirm`); await post(page, `/purchase-orders/${po.id}/receive`, { date: day, lines: [{ lineNo: 1, qty: '4' }] }); return po }
  const a = await sell(), b = await sell(), po = await buy(WH), shj = await buy('WH-SHJ')
  const prn = await post(page, '/purchase-returns', { poId: po.id, date: day, reason: 'Damaged in transit', lines: [{ lineNo: 1, qty: '1' }] }), prnShj = await post(page, '/purchase-returns', { poId: shj.id, date: day, reason: 'Wrong colour', lines: [{ lineNo: 1, qty: '1' }] })
  const bill = await post(page, '/purchase-bills', { supplierId: s.id, supplierInvoiceNo: `SI-${uniq()}`, poId: po.id, date: day, lines: [{ poLineNo: 1, qty: '3' }] })
  const rv = await post(page, '/customer-receipts', { customerId: c.id, date: day, bankAccount: '1110', amount: '100', reference: 'TT-4471', branchId: 'BR-DXB', allocations: [{ invoiceId: a.v.id, amount: '100' }] })
  const pv = await post(page, '/supplier-payments', { supplierId: s.id, amount: '20', bankAccount: '1110', date: day, allocations: [{ billId: bill.id, amount: '20' }] })
  const cn = (await post(page, `/sales-invoices/${a.v.id}/credit-note`, { reason: 'Damaged in transit', lines: [{ lineNo: 1, qty: '1', returnQty: '1' }] })).creditNote as Row
  const cheque = async () => post(page, '/pdcs/receive', { customerId: c.id, chequeNo: uniq().slice(0, 7), bankName: 'Emirates NBD', chequeDate: day, amount: '50', date: day, invoiceIds: [b.v.id] })
  const pdc = await cheque(), bounced = await cheque(); await post(page, `/pdcs/${bounced.id}/deposit`, { date: day }); await post(page, `/pdcs/${bounced.id}/bounce`, { date: day, reason: 'Not enough money in the account' })
  const claimOf = () => post(page, '/expense-claims', { empId: 'e5', lines: [{ account: '6200', description: 'Taxi to customs', amount: '85', withVat: false }] })
  const claim = await claimOf(), refused = await claimOf(); await post(page, `/expense-claims/${refused.id}/reject`, { note: 'No receipt attached' })
  const prj = await post(page, '/projects', { name: `Shop refit ${uniq()}`, customerId: c.id, branchId: 'BR-DXB', start: day, end: day, billing: 'fixed', contractValue: '10000', budgetCost: '6000', rate: '0' })
  await post(page, `/projects/${prj.id}/tasks`, { title: 'Fix the ceiling panels', empId: 'e5', due: day, estHours: '12' })
  const svc = await post(page, '/service-calls', { customerId: c.id, issue: 'Panel flickers', priority: 'Low' })
  // no steps: posted is all there is to them
  const alone = await post(page, '/credit-notes', { customerId: c.id, wh: WH, date: day, reason: 'Damaged in transit', lines: [{ sku: 'LED-12', qty: '1', unitPrice: '40' }] })
  const ste = await post(page, '/adjustments', { wh: WH, reason: 'found', lines: [{ sku: 'LED-12', qty: 1 }] })
  const jv = await post(page, '/journals', { narration: 'Office cleaning accrual', branchId: 'BR-DXB', date: day, lines: [{ account: '6300', debit: '10' }, { account: '1110', credit: '10' }] })
  // a return asked for first, and an invoice draft without an order, both waiting for the Owner
  await publish(page, { approvals: [OWNER_RULE('sales_return.post'), OWNER_RULE('invoice.post')] })
  await as(page, 'arjun'); const rr = (await post(page, `/sales-invoices/${b.v.id}/credit-note`, { reason: 'Not needed any more', lines: [{ lineNo: 1, qty: '1', returnQty: '1' }] })).returnRequest as Row
  await as(page, 'aisha'); const df = (await post(page, '/posting-drafts', { docType: 'invoice', path: '/sales-invoices', payload: { customerId: c.id, wh: WH, date: day, deliver: true, lines: [{ sku: 'LED-12', qty: '1', unitPrice: '40' }] }, form: {}, summary: { party: c.name, amount: '42', date: day, text: '1 LED-12' } })).draft as Row
  await post(page, `/posting-drafts/${df.id}/submit`); await as(page, 'layla'); await publish(page, {})
  return { c, s, a, b, po, prn, prnShj, rv, pv, cn, pdc, bounced, claim, refused, prj, svc, alone, ste, jv, rr, df }
}
type Seed = Awaited<ReturnType<typeof seed>>
const open = async (page: Page, kind: string, id: string) => { await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind, id }))}#/home`); await ready(page); await expect(drawer(page)).toBeVisible() }
/** opened from its list, for the ones without an address of their own */
const fromList = async (page: Page, url: string, row: string, tab = '') => {
  // the list is read at a computer's width; the document is then looked at in the size asked for
  const size = page.viewportSize()!; await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/' + url); await page.reload(); await ready(page); const b = page.getByTestId('branch-select'); if (await b.isVisible()) await b.selectOption(await b.locator('option[value="all"]').count() ? 'all' : { label: 'Dubai' })
  if (tab) await page.getByTestId(tab).click(); await page.getByRole('row', { name: new RegExp(row) }).first().locator('td').first().click(); await expect(drawer(page)).toBeVisible(); await page.setViewportSize(size)
}
/** name, how it opens, its button, and what a step says of it */
type Look = [name: string, show: (p: Page) => Promise<void>, button: string, states: Record<string, string>]
const looks = (x: Seed): Look[] => {
  const at = (kind: string, id: string) => (p: Page) => open(p, kind, id)
  return [
    ['delivery-note', p => fromList(p, '#/sales/delivery-notes', x.a.dn.docNo), 'dn-progress', { delivery_note: 'done', invoice: 'done', payment: 'part' }],
    ['receipt', at('payment', x.rv.id), 'payment-progress', { sales_order: 'done', payment: 'part' }],
    ['credit-note', at('srn', x.cn.id), 'srn-progress', { invoice: 'done', sales_return: 'done' }],
    ['return-request', at('retreq', x.rr.id), 'rr-progress', { sales_return_request: 'waiting' }],
    ['invoice-draft', p => fromList(p, '#/sales/invoices', x.df.draftNo, 'tab-draft'), 'pdraft-progress', { quotation: 'passed', sales_order: 'passed', invoice: 'waiting', payment: 'later' }],
    ['purchase-return', at('prn', x.prn.id), 'prn-progress', { goods_receipt: 'part', purchase_return: 'done' }],
    ['supplier-payment', at('payment', x.pv.id), 'payment-progress', { bill: 'part', payment: 'part' }],
    ['cheque', at('pdc', x.pdc.id), 'pdc-progress', { 1: 'done', 3: 'now', 4: 'later' }],
    ['cheque-returned', at('pdc', x.bounced.id), 'pdc-progress', { 3: 'done', 4: 'stopped' }],
    ['expense-claim', at('claim', x.claim.id), 'claim-progress', { 1: 'done', 2: 'now', 3: 'later' }],
    ['expense-claim-rejected', at('claim', x.refused.id), 'claim-progress', { 1: 'done', 2: 'stopped' }],
    ['project', at('project', x.prj.id), 'project-progress', { 1: 'done', 2: 'now', 3: 'later' }],
    ['service-call', at('service', x.svc.id), 'service-progress', { 1: 'done', 2: 'now', 4: 'later' }],
  ]
}
/** words cut, off the screen, or a sideways slide, in the strip and in the panel */
const wrong = (page: Page) => page.evaluate(() => {
  const bad: string[] = []; if (document.documentElement.scrollWidth > innerWidth + 1) bad.push('the page slides sideways')
  for (const el of document.querySelectorAll<HTMLElement>('.drawer .drawer-strip, [data-testid="live-path"]')) {
    if (el.scrollWidth > el.clientWidth + 1) bad.push(`slides sideways: ${el.className}`)
    for (const x of el.querySelectorAll<HTMLElement>('button, .lp-name, .lp-doc, .lp-head, dd')) { const r = x.getBoundingClientRect(); if (r.width && (r.left < -1 || r.right > innerWidth + 1 || x.scrollWidth > x.clientWidth + 2 && getComputedStyle(x).display !== 'inline')) bad.push(`cut: ${x.textContent}`) }
  }
  return bad
})
const view = async (page: Page, [name, show, button, states]: Look, shot: string) => {
  await show(page); const b = drawer(page).getByTestId(button); await expect(b, name).toBeVisible()
  // the same place on every document: the end of the strip under the title
  expect.soft(await b.evaluate(e => !!e.closest('.drawer-strip') && !!e.closest('.chain-links')), `${name}: its place`).toBe(true)
  if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}/${shot}-${name}-strip.png` }) }
  expect.soft(await wrong(page), `${shot} ${name} strip`).toEqual([])
  await b.click(); const panel = page.getByTestId('live-path'); await expect(panel.getByTestId('lp-head'), name).toBeVisible(); await expect(panel.getByTestId('lp-error')).toHaveCount(0)
  for (const [id, s] of Object.entries(states)) await expect.soft(panel.getByTestId(`lp-step-${id}`), `${name}: ${id}`).toHaveAttribute('data-state', s)
  if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${shot}-${name}.png` }) }
  expect.soft(await wrong(page), `${shot} ${name}`).toEqual([])
}

test('every document with steps shows View progress in the same place, on a computer, on phones and in Arabic; one without steps does not', async ({ browser }) => {
  test.setTimeout(560_000)
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1 }), page = await ctx.newPage()
  await signIn(page, 'layla'); const x = await seed(page)
  for (const [w, h] of [[1440, 900], [390, 800], [360, 740]] as const) { await page.setViewportSize({ width: w, height: h }); for (const l of looks(x)) await view(page, l, `${w}-en`) }
  for (const [kind, id] of [['srn', x.alone.id], ['ste', x.ste.id], ['journal', x.jv.sourceId]] as const) { await open(page, kind, id); await expect(drawer(page).getByTestId('doc-facts')).toBeVisible(); await expect(drawer(page).getByText('View progress'), kind).toHaveCount(0) }
  // what it came from opens over it, and closing brings this document back
  await page.setViewportSize({ width: 1440, height: 900 }); await open(page, 'srn', x.cn.id); await drawer(page).getByTestId('srn-progress').click(); await page.getByTestId(`lp-open-${x.a.v.docNo}`).click(); await expect(drawer(page).locator('h2').first()).toContainText(x.a.v.docNo)
  await page.goto('/'); await ready(page); await page.getByTestId('lang-toggle').click(); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  for (const [w, h] of [[1440, 900], [390, 800]] as const) {
    await page.setViewportSize({ width: w, height: h })
    for (const l of looks(x)) { await view(page, l, `${w}-ar`); const said = (await page.getByTestId('live-path').locator('.lp-name, .lp-head').allTextContents()).join(' ').replace(/Owner/g, '') /* a role's own name */; expect.soft(said, `${l[0]} in Arabic`).not.toMatch(/[A-Za-z]{4,}/) }
  }
  await ctx.close()
})

test('each role: the documents it opens show their progress, and no button leads to a refusal', async ({ browser }) => {
  test.setTimeout(300_000)
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 } }), page = await ctx.newPage()
  await signIn(page, 'layla'); const x = await seed(page), all = looks(x), of = (...n: string[]) => all.filter(l => n.includes(l[0]))
  for (const [who, own] of [
    ['aisha', of('delivery-note', 'credit-note', 'return-request', 'invoice-draft')],
    ['arjun', of('receipt', 'credit-note', 'return-request', 'supplier-payment', 'cheque', 'cheque-returned', 'expense-claim', 'expense-claim-rejected')],
    ['yousuf', [['purchase-return', p => open(p, 'prn', x.prnShj.id), 'prn-progress', { goods_receipt: 'part', purchase_return: 'done' }]]],
    ['mariam', of('expense-claim', 'expense-claim-rejected')],
  ] as [string, Look[]][]) { await signIn(page, who); for (const l of own) await view(page, l, `390-${who}`) }
  // Sales reads a receipt but not the money's own path: no button, rather than one that is refused
  await signIn(page, 'aisha'); await open(page, 'payment', x.rv.id); await expect(drawer(page).getByTestId('payment-progress')).toHaveCount(0)
  await ctx.close()
})

test('the panel moves on with the document: a cheque deposited and cleared, a claim approved and paid, a service call done', async ({ page }) => {
  test.setTimeout(200_000)
  await signIn(page, 'layla'); const x = await seed(page), day = today(), step = (n: number) => page.getByTestId(`lp-step-${n}`), head = page.getByTestId('lp-head')
  const see = async (kind: string, id: string, b: string) => { await open(page, kind, id); await drawer(page).getByTestId(b).click(); await expect(head).toBeVisible() }
  await see('pdc', x.pdc.id, 'pdc-progress'); await expect(head).toHaveText('Next: Deposited.'); await expect(step(3)).toContainText('Finance')
  await post(page, `/pdcs/${x.pdc.id}/deposit`, { date: day }); await see('pdc', x.pdc.id, 'pdc-progress'); await expect(head).toHaveText('Next: Cleared.')
  await post(page, `/pdcs/${x.pdc.id}/clear`, { date: day }); await see('pdc', x.pdc.id, 'pdc-progress'); await expect(head).toHaveText('Everything is done.')
  await see('claim', x.claim.id, 'claim-progress'); await expect(head).toHaveText('Next: Approved.'); await post(page, `/expense-claims/${x.claim.id}/approve`, { note: '' }); await see('claim', x.claim.id, 'claim-progress'); await expect(head).toHaveText('Next: Reimbursed.'); await expect(step(2)).toContainText('Layla Haddad')
  await see('claim', x.refused.id, 'claim-progress'); await expect(head).toHaveText('This process has stopped.'); await expect(step(3)).toHaveCount(0)
  await see('service', x.svc.id, 'service-progress'); await expect(head).toHaveText('Next: Visit booked.')
  // approved and posted: the request names its credit note
  const q = ((await (await page.request.get('/api/approvals?scope=mine')).json()) as Row[]).find(r => (r.docId ?? r.doc_id) === x.rr.id); if (q) await post(page, `/approvals/${q.id}/approve`)
  await see('retreq', x.rr.id, 'rr-progress'); await expect(step(1)).toHaveCount(0); const s = page.getByTestId('lp-step-sales_return_request'); await expect(s).toContainText('Return request'); await expect(s).toContainText('Approved')
  if (await s.getAttribute('data-state') === 'now') { await post(page, `/return-requests/${x.rr.id}/post`); await see('retreq', x.rr.id, 'rr-progress') }
  await expect(s).toHaveAttribute('data-state', 'done'); await expect(page.getByTestId('lp-step-sales_return')).toHaveAttribute('data-state', 'done')
})

test('payroll on its own page: prepared, approved, paid', async ({ page }) => {
  test.setTimeout(120_000)
  await signIn(page, 'mariam'); await page.goto('/#/hr/payroll'); await page.reload(); await ready(page); await expect(page.getByTestId('pr-list')).toBeVisible(); await page.waitForTimeout(1500)
  if (await page.getByTestId('pr-new').count()) { await page.getByTestId('pr-new').click(); await expect(page.getByTestId('pr-new')).toHaveCount(0); await page.waitForTimeout(1500) }
  if (!await page.getByTestId('payroll-progress').count()) await page.getByTestId('pr-list').locator('tbody tr').first().locator('td').first().click()
  await page.getByTestId('payroll-progress').click(); await expect(page.getByTestId('lp-step-1')).toContainText('Prepared'); await expect(page.getByTestId('lp-step-3')).toBeVisible()
  if (SHOTS) for (const [w, h] of [[1440, 900], [390, 800]] as const) { await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${w}-en-payroll.png` }) }
  await page.setViewportSize({ width: 390, height: 800 }); expect(await wrong(page)).toEqual([])
})
