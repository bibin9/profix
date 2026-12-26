import { forgetBranches } from './branch-memory'
import { test, expect, type Page } from '@playwright/test'
import http from 'node:http'

/* Phase 5, step 1 (23 Dec): a supplier's bill read from its PDF or photo on New purchase bill.
   - off until an administrator switches it on; only those who enter bills see it
   - the form fills itself, the paper stays beside it and is attached; what is unsure or fails a check is amber and listed
   - Save keeps a draft; Submit appears once every point is ticked or corrected, and follows the approval flow
   - the AI service is a stand-in on port 4199 (e2e-server/start.sh; E2E_AI_PORT for another). As a person works: no test-only submit or landing. */
test.use({ storageState: { cookies: [], origins: [] } })
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
type R = Record<string, any>
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const api = async (page: Page, method: 'get' | 'post' | 'put', path: string, data?: object): Promise<any> => { const r = await page.request[method]('/api' + path, data ? { data } : {}); expect(r.status(), `${path} ${await r.text()}`).toBe(200); return r.json() }
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())

let answer: R = {}, down = false, mock: http.Server
test.beforeAll(async () => {
  mock = http.createServer((q, res) => { q.resume(); q.on('end', () => {
    res.writeHead(down ? 400 : 200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(down ? { type: 'error', error: { type: 'api_error', message: 'x' } } : { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 4200, output_tokens: 500 }, content: [{ type: 'text', text: JSON.stringify(answer) }] }))
  }) })
  await new Promise<void>(r => mock.listen(Number(process.env.E2E_AI_PORT ?? 4199), '127.0.0.1', () => r()))
})
test.afterAll(async () => { await new Promise<void>(r => mock.close(() => r())) })
test.beforeEach(() => forgetBranches())

const RUN = String(Date.now()).slice(-5)
interface Paper { from: string; trn?: string; no: string; po?: string; lines: [code: string, what: string, qty: number, price: number][]; bank?: string }
const money = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2 })
/** The bill as the supplier would send it, and what a reader finds on it. */
const paper = async (page: Page, b: Paper, as: 'pdf' | 'png' = 'pdf') => {
  const net = b.lines.reduce((t, l) => t + l[2] * l[3], 0), vat = Math.round(net * 5) / 100
  const p = await page.context().newPage()
  await p.setViewportSize({ width: 794, height: 1000 })
  await p.setContent(`<body style="font:15px Arial;padding:46px;color:#222"><h2 style="margin:0">${b.from}</h2><div>P.O. Box 4471, Dubai, UAE</div>${b.trn ? `<div>TRN ${b.trn}</div>` : ''}
    <h1 style="text-align:right;margin:20px 0">TAX INVOICE</h1><table style="width:100%"><tr><td>Bill to<br><b>Marwa Coast Trading LLC</b><br>TRN 100000000000003</td><td style="text-align:right">Invoice no. <b>${b.no}</b><br>Date ${today().split('-').reverse().join('/')}${b.po ? `<br>Your LPO ${b.po}` : ''}</td></tr></table>
    <table style="width:100%;margin-top:26px;border-collapse:collapse" border="1" cellpadding="7"><tr style="background:#eee"><th>Code</th><th>Description</th><th>Qty</th><th>Unit price</th><th>Amount</th></tr>
    ${b.lines.map(l => `<tr><td>${l[0]}</td><td>${l[1]}</td><td align="right">${l[2]}</td><td align="right">${money(l[3])}</td><td align="right">${money(l[2] * l[3])}</td></tr>`).join('')}</table>
    <p style="text-align:right">Total before VAT AED ${money(net)}<br>VAT 5% AED ${money(vat)}<br><b>Total AED ${money(net + vat)}</b></p>${b.bank ? `<p>Bank: IBAN ${b.bank}</p>` : ''}</body>`)
  const buffer = as === 'pdf' ? await p.pdf({ format: 'A4', printBackground: true }) : await p.screenshot()
  await p.close()
  answer = { is_supplier_bill: true, what_it_is: 'Tax invoice', supplier_name: b.from, supplier_trn: b.trn ?? '', supplier_iban: b.bank ?? '', billed_to_name: 'Marwa Coast Trading LLC', billed_to_trn: '100000000000003', invoice_number: b.no, invoice_date: today(), currency: 'AED', purchase_order: b.po ?? '', discount: '',
    net_total: String(net), vat_total: String(vat), grand_total: String(net + vat), lines: b.lines.map(l => ({ code: l[0], description: l[1], quantity: String(l[2]), unit_price: String(l[3]), amount: String(l[2] * l[3]) })), unclear: [] }
  return { name: `${b.no}.${as}`, mimeType: as === 'pdf' ? 'application/pdf' : 'image/png', buffer }
}
const newBill = async (page: Page) => { await page.goto('/#/finance/bills'); await page.getByTestId('bill-new').click(); await expect(page.getByTestId('bill-ref')).toBeVisible() }
const readIn = async (page: Page, f: { name: string; mimeType: string; buffer: Buffer }) => { await page.getByTestId('bill-read-file').setInputFiles(f) }
const save = async (page: Page) => { await page.getByTestId('bill-save').click(); await expect(page.getByTestId('bill-save')).toHaveCount(0) }
const draftOf = async (page: Page, no: string): Promise<R> => (await api(page, 'get', '/posting-drafts?type=bill')).drafts.find((d: R) => d.summary.includes(no))
const openDraft = async (page: Page, no: string) => { const d = await draftOf(page, no); await page.goto('/#/finance/bills'); await page.reload(); await page.getByTestId('user-menu').waitFor(); if (!(await page.getByTestId(`pdraft-row-${d.draftNo}`).isVisible().catch(() => false))) await page.getByRole('tab', { name: /Draft/ }).or(page.getByRole('button', { name: /^Drafts?\b/ })).first().click(); await page.getByTestId(`pdraft-row-${d.draftNo}`).click(); await expect(page.getByTestId('pdraft-view')).toBeVisible(); return d }
const tickAll = async (page: Page) => { const p = page.getByTestId('bill-points'); while (Number(await p.getAttribute('data-left')) > 0) { const n = await p.getAttribute('data-left'); await p.locator('li[data-done="false"] input:enabled').first().check(); await expect(p).not.toHaveAttribute('data-left', n!) } }
const order = async (page: Page, qty: number[], supplierId = 's3', wh = 'WH-DXB-MAIN') => {
  const po = await api(page, 'post', '/purchase-orders', { supplierId, wh, lines: [{ sku: 'LED-12', qty: 10, unitPrice: '30' }, { sku: 'CBL-25', qty: 5, unitPrice: '100' }] })
  if (po.status === 'draft') await api(page, 'post', `/purchase-orders/${po.id}/confirm`, {})
  await api(page, 'post', `/purchase-orders/${po.id}/receive`, { lines: qty.map((q, i) => ({ lineNo: i + 1, qty: q })).filter(l => l.qty) })
  return po
}
const NORTH = 'Northgate Switchgear Trading LLC'

test('it is off until an administrator switches it on, on the AI settings', async ({ page }) => {
  await signIn(page, 'arjun'); await newBill(page)
  await page.waitForTimeout(500); await expect(page.getByTestId('bill-read')).toHaveCount(0)
  await signIn(page, 'layla'); await page.goto('/#/settings/assist')
  await expect(page.getByTestId('ai-bills-on')).toBeDisabled()
  await page.getByTestId('ai-key').fill('sk-ant-api03-E2E_stand_in_key_0001'); await page.getByTestId('ai-bills-on').click()
  await page.getByTestId('ai-bills-on').scrollIntoViewIfNeeded(); await shot(page, '01-settings-switch')
  await page.getByTestId('ai-save').click(); await expect(page.getByTestId('ai-msg')).toBeVisible()
  const s = await api(page, 'get', '/settings/ai'); expect([s.readBills, s.enabled]).toEqual([true, false])
})

test('order, part receipt, bill from PDF: points to check, Save, Edit, tick, Submit, posted with its file, then paid', async ({ page }) => {
  await signIn(page, 'layla'); const po = await order(page, [6, 5])
  await signIn(page, 'arjun'); await newBill(page); await shot(page, '02-new-bill-button')
  await readIn(page, await paper(page, { from: NORTH, no: `NG-${RUN}`, po: po.docNo, lines: [['LED-12', 'LED Panel 12W', 10, 33], ['CBL-25', 'Copper Cable 2.5mm (100m)', 5, 100]] }))
  await expect(page.getByTestId('bill-points')).toHaveAttribute('data-left', '3')
  for (const c of ['qty_over', 'price_over', 'form_total']) await expect(page.getByTestId(`bill-point-${c}`)).toBeVisible()
  await expect(page.getByTestId('bill-po')).toHaveValue(po.id); await expect(page.getByTestId('bill-ref')).toHaveValue(`NG-${RUN}`)
  await expect(page.getByTestId('bill-po-qty-LED-12')).toHaveValue('6'); await expect(page.getByTestId('bill-po-price-LED-12')).toHaveValue('33')
  await expect(page.getByTestId('bill-paper').locator('canvas')).toBeVisible(); await expect(page.getByTestId('att-pending-row')).toHaveCount(1)
  await shot(page, '03-bill-read-against-order')
  await save(page)
  let d = await openDraft(page, `NG-${RUN}`)
  await expect(page.getByTestId('pdraft-to-check')).toContainText('3 points'); await expect(page.getByTestId('pdraft-submit')).toHaveCount(0); await shot(page, '04-draft-waits-no-submit')
  await page.getByTestId('pdraft-edit').click()
  await expect(page.getByTestId('bill-points')).toHaveAttribute('data-left', '3'); await expect(page.getByTestId('bill-paper').locator('canvas')).toBeVisible()
  await expect(page.getByTestId('bill-po-qty-LED-12')).toHaveValue('6')
  await tickAll(page); await expect(page.getByTestId('bill-po-price-LED-12')).toHaveValue('33'); await shot(page, '05-every-point-ticked')
  await save(page)
  d = await openDraft(page, `NG-${RUN}`); await expect(page.getByTestId('pdraft-to-check')).toHaveCount(0); await shot(page, '06-draft-ready-submit')
  await page.getByTestId('pdraft-submit').click(); await expect(page.getByTestId('pdraft-view')).toHaveCount(0)
  await shot(page, '07-bill-posted')
  const done = await api(page, 'get', `/posting-drafts/${d.id}`); expect(done.status).toBe('submitted')
  const files = await api(page, 'get', `/attachments?docType=purchase_bill&docId=${done.submittedDocId}`); expect(JSON.stringify(files)).toContain(`NG-${RUN}.pdf`)
  const billNow = async () => (await api(page, 'get', '/purchase-bills')).find((x: R) => x.id === done.submittedDocId)
  const b = await billNow(); expect(Number(b.total)).toBe(732.9)
  await api(page, 'post', '/supplier-payments', { supplierId: 's3', amount: '732.90', bankAccount: '1110', date: today(), allocations: [{ billId: b.id, amount: '732.90' }] })
  expect(Number((await billNow()).outstanding)).toBe(0)
})

test('a clean bill has nothing to check: one Save, one Submit', async ({ page }) => {
  await signIn(page, 'layla'); const po = await order(page, [10, 5]); await newBill(page)
  await readIn(page, await paper(page, { from: NORTH, no: `OK-${RUN}`, po: po.docNo, lines: [['LED-12', 'LED Panel 12W', 10, 30], ['CBL-25', 'Copper Cable 2.5mm (100m)', 5, 100]] }))
  await expect(page.getByTestId('bill-points-none')).toBeVisible(); await shot(page, '08-nothing-to-check-owner')
  await save(page); await openDraft(page, `OK-${RUN}`); await page.getByTestId('pdraft-submit').click(); await expect(page.getByTestId('pdraft-view')).toHaveCount(0)
})

test('a photo from a new supplier, stock and fee lines: "+ New supplier" opens filled in, and nothing on the bill is lost', async ({ page }) => {
  await signIn(page, 'layla'); await newBill(page)
  await readIn(page, await paper(page, { from: `Al Noor Hardware ${RUN} LLC`, trn: `1005000${RUN}00003`.slice(0, 15).padEnd(15, '3'), no: `AN-${RUN}`, lines: [['LED-12', 'LED Panel 12W', 4, 25], ['', 'Delivery charge', 1, 40]] }, 'png'))
  await expect(page.getByTestId('bill-points')).toHaveAttribute('data-left', '4')
  await expect(page.getByTestId('bill-point-supplier_new').locator('input')).toBeDisabled(); await expect(page.getByTestId('bill-paper').locator('img')).toBeVisible()
  await shot(page, '09-new-supplier-mixed-lines')
  await page.getByTestId('bill-new-supplier').click()
  const form = page.getByRole('dialog').last(); await expect(form.locator('input').first()).toBeVisible(); await shot(page, '10-new-supplier-popup')
  await expect(form.locator(`input[value="Al Noor Hardware ${RUN} LLC"]`)).toHaveCount(1)
  await form.getByLabel(/^Phone/).first().fill('501234567'); await form.getByLabel(/^Address line 1/).first().fill('Warehouse 6, Al Quoz 3'); await form.getByLabel(/^Trade licence expiry/).first().fill('2028-12-31')
  await form.getByRole('button', { name: /^Save/ }).click()
  await page.waitForTimeout(800); await shot(page, '11-after-new-supplier')
  await expect(page.getByTestId('bill-point-supplier_new')).toHaveAttribute('data-done', 'true'); await expect(page.getByTestId('bill-ref')).toHaveValue(`AN-${RUN}`)
  await expect(page.getByTestId('bill-items')).toContainText('LED-12')
  await expect(page.getByTestId('bill-point-line_left')).toContainText('Delivery charge')
  await tickAll(page); await save(page); await openDraft(page, `AN-${RUN}`); await page.getByTestId('pdraft-submit').click(); await expect(page.getByTestId('pdraft-view')).toHaveCount(0)
})

test('an expense bill; the same bill again; a quotation; the AI service down: a plain message and an empty form', async ({ page }) => {
  await signIn(page, 'arjun'); await newBill(page)
  const f = await paper(page, { from: NORTH, no: `EX-${RUN}`, lines: [['', 'Panel maintenance, December', 1, 815]] })
  await readIn(page, f); await expect(page.getByTestId('bill-net')).toHaveValue('815'); await expect(page.getByTestId('bill-point-where_expense')).toBeVisible(); await shot(page, '12-expense-bill'); await tickAll(page)
  await save(page); await openDraft(page, `EX-${RUN}`); await page.getByTestId('pdraft-submit').click(); await expect(page.getByTestId('pdraft-view')).toHaveCount(0)
  await newBill(page); await readIn(page, f)
  await expect(page.getByTestId('bill-read-stop')).toContainText('already entered'); await expect(page.getByTestId('bill-ref')).toHaveValue(''); await expect(page.getByTestId('bill-read-open')).toBeVisible(); await shot(page, '13-same-bill-again')
  answer = { ...answer, is_supplier_bill: false, what_it_is: 'a quotation' }; await readIn(page, f); await expect(page.getByTestId('bill-read-stop')).toContainText('a quotation'); await shot(page, '14-not-a-bill')
  down = true; await readIn(page, f); await expect(page.getByTestId('bill-read-stop')).toContainText('AI service'); await shot(page, '15-ai-down'); down = false
  await expect(page.getByTestId('att-pending-row')).toHaveCount(0)
})

test('no order number: the order is chosen by hand and its lines fill then', async ({ page }) => {
  await signIn(page, 'layla'); const a = await order(page, [2, 5], 's4'), b = await order(page, [4, 5], 's4')
  await signIn(page, 'arjun'); await newBill(page)
  await readIn(page, await paper(page, { from: 'Lumenbay Accessories FZCO', no: `LB-${RUN}`, lines: [['LED-12', 'LED Panel 12W', 4, 30]] }))
  await expect(page.getByTestId('bill-point-po_choose').locator('input')).toBeDisabled(); await expect(page.getByTestId('bill-po')).toHaveClass(/ai-unsure/); await shot(page, '16-choose-the-order')
  await page.getByTestId('bill-po').selectOption(b.id)
  await expect(page.getByTestId('bill-po-qty-LED-12')).toHaveValue('4'); await expect(page.getByTestId('bill-po-qty-CBL-25')).toHaveValue('0'); await expect(page.getByTestId('bill-points')).toHaveAttribute('data-left', '0'); await shot(page, '17-order-chosen')
  await page.getByTestId('bill-po').selectOption(a.id); await expect(page.getByTestId('bill-point-qty_over')).toBeVisible()
})

test('goods in Sharjah, with approval set in Process Setup: Finance submits, the Owner approves, then it posts once', async ({ page }) => {
  await signIn(page, 'layla'); const setup = async (definition: object) => { await page.request.get('/api/process/setup'); await api(page, 'put', '/process/templates/pt-purchase/draft', { definition }); await api(page, 'post', '/process/templates/pt-purchase/publish', { note: 'test setup' }) }
  await setup({ approvals: [{ id: 'm', name: 'Bill above the order price', gate: 'bill.post', active: true, conditions: {}, when: { join: 'all', items: [{ field: 'billPriceOver', op: 'gt', value: 3 }] }, levels: [{ name: '', need: 'any', roles: ['owner'], users: [] }] }] })
  try {
    const po = await order(page, [10, 5], 's3', 'WH-SHJ')
    await signIn(page, 'arjun'); await newBill(page)
    await readIn(page, await paper(page, { from: NORTH, no: `SH-${RUN}`, po: po.docNo, lines: [['LED-12', 'LED Panel 12W', 10, 33], ['CBL-25', 'Copper Cable 2.5mm (100m)', 5, 100]] }))
    await expect(page.getByTestId('bill-points')).toHaveAttribute('data-left', '1'); await tickAll(page); await save(page)
    const d = await openDraft(page, `SH-${RUN}`); await page.getByTestId('pdraft-submit').click()
    await expect.poll(async () => (await api(page, 'get', `/posting-drafts/${d.id}`)).approval?.status).toBe('pending')
    await openDraft(page, `SH-${RUN}`); await expect(page.getByTestId('pdraft-submit')).toHaveCount(0); await expect(page.getByTestId('proc-approve')).toHaveCount(0); await shot(page, '23-finance-waits-for-approval')
    await signIn(page, 'layla'); await openDraft(page, `SH-${RUN}`); await shot(page, '24-owner-approves'); await page.getByTestId('proc-approve').click(); await expect(page.getByTestId('proc-approve')).toHaveCount(0)
    await signIn(page, 'arjun'); await openDraft(page, `SH-${RUN}`); await expect(page.getByTestId('pdraft-submit')).toHaveText(/Post/); await shot(page, '25-finance-posts'); await page.getByTestId('pdraft-submit').click()
    await expect.poll(async () => (await api(page, 'get', `/posting-drafts/${d.id}`)).status).toBe('submitted')
    expect((await api(page, 'get', '/purchase-bills')).filter((b: R) => b.supplierInvoiceNo === `SH-${RUN}`)).toHaveLength(1)
  } finally { await signIn(page, 'layla'); await setup({}) }
})

test('roles: warehouse, sales and HR are not offered it', async ({ page }) => {
  for (const who of ['yousuf', 'aisha', 'mariam']) {
    await signIn(page, who); await page.goto('/#/finance/bills'); await page.waitForTimeout(600)
    await expect(page.getByTestId('bill-new')).toHaveCount(0); await shot(page, `18-role-${who}`)
    expect((await page.request.post('/api/ai/read-bill', { data: { fileName: 'a.pdf', content: 'JVBERi0=' } })).status()).toBe(403)
  }
})

test('phone, tablet and Arabic', async ({ page }) => {
  await signIn(page, 'layla'); const po = await order(page, [6, 5]); await signIn(page, 'arjun')
  const f = await paper(page, { from: NORTH, no: `PH-${RUN}`, po: po.docNo, lines: [['LED-12', 'LED Panel 12W', 10, 34], ['CBL-25', 'Copper Cable 2.5mm (100m)', 5, 100]] })
  for (const [name, width, height] of [['phone', 390, 844], ['tablet', 820, 1180]] as const) {
    await page.setViewportSize({ width, height }); await newBill(page); await readIn(page, f); await expect(page.getByTestId('bill-points')).toHaveAttribute('data-left', '3')
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
    await shot(page, `19-${name}-top`); await page.getByTestId('bill-points').scrollIntoViewIfNeeded(); await shot(page, `19-${name}-points`)
    await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(() => localStorage.setItem('qanat.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('qanat.prefs') || '{}'), lang: 'ar' }))); await page.reload(); await newBill(page); await readIn(page, f)
  await expect(page.getByTestId('bill-points')).toContainText('نقاط'); await shot(page, '20-arabic')
})

test('the Assist card opens the same form; usage lists the bills read; removing the key takes the button away', async ({ page }) => {
  await signIn(page, 'layla'); await page.goto('/#/reports/assist'); await page.getByTestId('doc-supplier-bill').scrollIntoViewIfNeeded(); await shot(page, '21-assist-card')
  await page.getByTestId('doc-supplier-bill').click(); await expect(page.getByTestId('bill-read')).toBeVisible()
  await page.goto('/#/settings/assist'); await page.reload(); await expect(page.getByTestId('ai-usage-recent')).toContainText('Bill: '); await page.getByTestId('ai-usage-recent').scrollIntoViewIfNeeded(); await shot(page, '22-usage')
  await page.getByTestId('ai-key-remove').click(); await expect(page.getByTestId('ai-bills-on')).toBeDisabled()
  await newBill(page); await page.waitForTimeout(500); await expect(page.getByTestId('bill-read')).toHaveCount(0)
})
