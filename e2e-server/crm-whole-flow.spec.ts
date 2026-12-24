import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* CRM, all stages together: the same sale walked twice, once from a lead through its deal and once as a direct quotation in Sales
   with no lead and no deal. Stock, service, part delivery, invoice, receipt and return come out the same, and only the first is tied
   to a deal. Then the BRD's acceptance rules on access and approvals, tried on the server. Screenshots go to CRM_SHOTS. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.CRM_SHOTS
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const ready = async (page: Page) => expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.evaluate(() => { localStorage.removeItem('profix.e2e.submitDrafts'); localStorage.removeItem('profix.e2e.openAfterSave') })
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await ready(page)
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<Row>
const post = async (page: Page, path: string, data: object = {}) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), `${path} ${await r.text()}`).toBe(200); return r.json() as Promise<Row> }
const onHand = async (page: Page, sku: string, wh: string) => Number(((await get(page, '/stock')) as unknown as Row[]).find(r => r.sku === sku && r.wh === wh)?.onHand ?? 0)
const today = () => new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
const uniq = () => `${Date.now() % 1000000}${Math.floor(Math.random() * 90 + 10)}`
const WH = 'WH-DXB-MAIN'
/** A page opened with every branch the user works in. */
const go = async (page: Page, url: string) => {
  await page.goto(url); await page.reload(); await ready(page)
  const b = page.getByTestId('branch-select')
  if (await b.isVisible().catch(() => false)) {
    const v = await b.locator('option').evaluateAll(o => o.map(x => (x as HTMLOptionElement).value))
    await b.selectOption(v.includes('all') ? 'all' : 'BR-DXB')
  }
}
/** After Save: the draft panel, with one of each button; answers its number. */
const kept = async (page: Page, name: string) => {
  await expect(toast(page)).toContainText(/saved as draft DRF-/)
  const v = page.getByTestId('pdraft-view')
  await expect(v).toBeVisible()
  for (const b of ['edit', 'delete', 'submit']) await expect(page.getByTestId(`pdraft-${b}`)).toHaveCount(1)
  // the message that it was saved never covers the draft's own buttons, and every line says what it is
  const msg = await toast(page).boundingBox(), btn = await page.getByTestId('pdraft-submit').boundingBox()
  expect(msg!.y + msg!.height <= btn!.y || msg!.x > btn!.x + btn!.width || msg!.y >= btn!.y + btn!.height, 'the message is clear of Submit').toBe(true)
  for (const td of await page.locator('[data-testid="pdraft-lines"] tbody tr td:first-child').allInnerTexts()) expect(td.trim()).not.toMatch(/^$|^Line \d+ of the order$/)
  await shot(page, `${name}-1-draft`)
  return (await v.getAttribute('data-no'))!
}
/** Submit: the draft's buttons go, and the posted document it became opens. */
const submit = async (page: Page, name: string) => {
  await page.getByTestId('pdraft-submit').click()
  await expect(page.getByTestId('pdraft-submit')).toHaveCount(0)
  await expect(page.getByTestId('pdraft-view')).toHaveCount(0)
  const said = await toast(page).innerText()
  const no = /posted from draft/.test(said) ? / ((?:[A-Z]+-)+\d{4}-\d+)/.exec(said)?.[1] : undefined
  expect(no, said).toBeTruthy()
  await expect(drawer(page)).toContainText(no!)
  await shot(page, `${name}-3-posted`)
  return no!
}
const openRow = async (page: Page, url: string, no: string) => {
  await go(page, url)
  const f = page.getByPlaceholder(/Filter this list|Search|Filter/).first()
  if (await f.isVisible().catch(() => false)) await f.fill(no)
  await page.getByRole('row', { name: new RegExp(no) }).first().locator('td').first().click()
  await expect(drawer(page)).toContainText(no)
}
const service = async (page: Page) => { const sku = `SVC-${uniq()}`; await post(page, '/items', { sku, name: 'Site installation', uom: 'PCS', brand: 'Generic', kind: 'service', category: 'Lighting', costPrice: '0', salePrice: '150' }); return sku }
test.describe.configure({ mode: 'serial', timeout: 150_000 })
test.use({ actionTimeout: 10_000, viewport: { width: 1360, height: 950 } })
test.beforeEach(() => forgetBranches())
let svc = '', deal: Row = {}, crmQuote: Row = {}, plain: Row = {}
const money: Record<string, number[]> = {}
const quoteOf = async (page: Page, id: string) => ((await get(page, '/quotations?full=1')) as unknown as Row[]).find(q => q.id === id)!
const invOf = async (page: Page, customerId: string) => ((await get(page, '/sales-invoices')) as unknown as Row[]).filter(i => i.customerId === customerId)
const openQuote = async (page: Page, no: string) => {
  await go(page, '/#/sales/quotations'); await page.getByRole('tab', { name: /^All/ }).first().click()
  await page.getByRole('textbox', { name: 'Filter Quotations' }).fill(no); await page.getByRole('cell', { name: no, exact: true }).click(); await expect(page.getByTestId('quote-print')).toBeVisible()
}
/** Submit, Mark as sent, accept, order, part delivery, invoice, receipt, return: every step by the role that takes it. */
async function sell(page: Page, q: Row, tag: string) {
  await openQuote(page, q.docNo)
  for (const b of ['quote-accept', 'quote-mark-sent', 'quote-revise']) await expect(page.getByTestId(b)).toHaveCount(0) // a draft is only submitted or edited
  await page.getByTestId('quote-submit').click(); await expect(page.getByTestId('quote-submit')).toHaveCount(0)
  await page.getByTestId('quote-mark-sent').click(); await expect(page.getByTestId('quote-revise')).toBeVisible(); await expect(page.getByTestId('quote-mark-sent')).toHaveCount(0); await shot(page, `${tag}-3-quotation-sent`)
  await page.getByTestId('quote-accept').click(); await page.getByTestId('qa-continue').click()
  await expect(page.getByTestId('qty-LED-12')).toHaveValue('6'); await page.getByTestId('so-save').click()
  await expect(page.getByTestId('so-deliver')).toHaveCount(0); await page.getByTestId('so-submit').click(); await expect(page.getByTestId('so-submit')).toHaveCount(0); await shot(page, `${tag}-4-order`)
  const so = ((await get(page, '/sales-orders')) as unknown as Row[]).find(o => o.customerId === q.customerId)!
  // once accepted there is no second order from it, neither on the screen nor from the API
  await openQuote(page, q.docNo); for (const b of ['quote-accept', 'quote-decline', 'quote-revise', 'quote-submit']) await expect(page.getByTestId(b)).toHaveCount(0)
  expect((await page.request.post(`/api/quotations/${q.id}/convert`, { data: { wh: WH } })).status()).toBeGreaterThanOrEqual(400)
  // 4 of the 6 go out
  await signIn(page, 'layla'); const before = await onHand(page, 'LED-12', WH)
  await post(page, `/sales-orders/${so.id}/deliver`, { date: today(), lines: [{ lineNo: 1, qty: '4' }] }); expect(await onHand(page, 'LED-12', WH)).toBe(before - 4)
  await signIn(page, 'arjun'); await openRow(page, '/#/sales/orders', so.docNo); await expect(page.getByTestId('so-deliver')).toHaveCount(0)
  await page.getByTestId('so-invoice').click(); await kept(page, `${tag}-5-invoice`); await submit(page, `${tag}-5-invoice`)
  await expect.poll(async () => (await invOf(page, q.customerId)).length, { timeout: 9000 }).toBe(1)
  const inv = await get(page, `/sales-invoices/${(await invOf(page, q.customerId))[0]!.id}`)
  expect((inv.lines as Row[]).map(l => [l.sku, Number(l.qty)])).toEqual([['LED-12', 4], [svc, 1]])
  // finance takes one back, then the rest is received
  await openRow(page, '/#/sales/invoices', inv.docNo); await page.getByTestId('inv-return').click(); await page.getByTestId('srn-qty-LED-12').fill('1'); await page.getByTestId('srn-reason').fill('Damaged in delivery'); await page.getByTestId('srn-save').click()
  await kept(page, `${tag}-6-return`); await submit(page, `${tag}-6-return`)
  await expect.poll(async () => Number((await get(page, `/sales-invoices/${inv.id}`)).credited ?? 0), { timeout: 9000 }).toBeGreaterThan(0)
  await go(page, '/#/finance/receipts'); await page.getByTestId('rcpt-new').click(); await page.getByTestId('rcpt-customer').selectOption(q.customerId); await page.getByTestId(`rcpt-tick-${inv.docNo}`).check()
  await page.getByTestId('rcpt-save').click(); await kept(page, `${tag}-7-receipt`); await submit(page, `${tag}-7-receipt`)
  const end = await get(page, `/sales-invoices/${inv.id}`); expect(Number(end.outstanding)).toBeCloseTo(0, 2)
  money[tag] = [Number(q.total), Number(end.total), Number(end.credited), Number(end.paid)]
}

test('from a lead: products, convert, the deal and its quotation, each made once', async ({ page }) => {
  await signIn(page, 'layla'); svc = await service(page)
  await signIn(page, 'aisha'); const n = uniq(), aisha = (await get(page, '/crm-setup')).people.find((p: Row) => p.name.startsWith('Aisha')).id
  const l = await post(page, '/leads', { name: 'Noura Hamad', company: `Whole Flow Fitout ${n}`, email: `noura${n}@flow.example`, phone: `+97150${n.slice(-7).padStart(7, '3')}`, source: 'Referral', city: 'Dubai', rating: 'Hot', ownerId: aisha, branchId: 'BR-DXB', items: [{ sku: 'LED-12', qty: 6 }, { sku: svc, qty: 1 }] })
  await go(page, '/#/crm/leads'); await page.getByTestId('lead-filter').fill(l.docNo ?? l.no); await page.getByTestId('lead-list').locator('tr', { hasText: l.docNo ?? l.no }).click()
  await page.getByTestId('lead-convert').click(); await expect(page.getByTestId('conv-items')).toBeChecked(); await shot(page, 'crm-1-convert-the-lead'); await page.getByTestId('conv-save').click(); await expect(toast(page)).toContainText('converted')
  const lead = ((await get(page, '/leads')) as unknown as Row[]).find(x => x.id === l.id)!
  deal = ((await get(page, '/deals')) as unknown as Row[]).find(x => x.lines?.some((y: Row) => y.sku === svc))!; expect(deal).toBeTruthy(); expect(JSON.stringify(lead)).toContain(deal.customerId)
  // the lead's owner is the customer's salesman, and its person is on the deal
  expect((await get(page, `/customers/${deal.customerId}`)).salesmanId).toBe(aisha); expect(deal.contactId).toBeTruthy()
  // a lead is converted once
  expect((await page.request.post(`/api/leads/${l.id}/convert`, { data: {} })).status()).toBeGreaterThanOrEqual(400)
  await go(page, '/#/crm/pipeline'); await page.getByTestId(`deal-${deal.docNo}`).click(); await page.getByTestId('deal-quote').click(); await expect(page.getByTestId('quote-submit')).toBeVisible(); await shot(page, 'crm-2-quotation-from-the-deal')
  deal = ((await get(page, '/deals')) as unknown as Row[]).find(x => x.id === deal.id)!; crmQuote = await quoteOf(page, deal.quoteId)
  expect([crmQuote.branchId, crmQuote.wh]).toEqual(['BR-DXB', WH]) // the lead's branch and its store, whatever branch the person has open
  expect((crmQuote.lines as Row[]).map(x => [x.sku, Number(x.qty)])).toEqual([['LED-12', 6], [svc, 1]])
  expect((await page.request.post(`/api/deals/${deal.id}/quote`, { data: {} })).status()).toBeGreaterThanOrEqual(400)
})
test('the deal\'s quotation is sold to the end, and the deal, the lead and the customer show it', async ({ page }) => {
  await signIn(page, 'aisha'); await sell(page, crmQuote, 'crm')
  await signIn(page, 'aisha'); const d = ((await get(page, '/deals')) as unknown as Row[]).find(x => x.id === deal.id)!; expect(d.stage).toBe('Won'); expect(d.soId).toBeTruthy()
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'deal', id: deal.id }))}#/crm/pipeline`); await expect(drawer(page)).toContainText('The deal is closed'); await shot(page, 'crm-8-deal-won')
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'profile', of: { type: 'customers', id: deal.customerId } }))}#/crm/customers`); await expect(page.getByTestId('party-360')).toBeVisible(); await shot(page, 'crm-9-customer-profile')
})
test('a direct quotation in Sales, with no lead and no deal, is sold to the end the same way with the same figures', async ({ page }) => {
  await signIn(page, 'layla'); const c = await post(page, '/customers', { name: `Direct Sale Trading ${uniq()}`, phone: '+971 4 555 0199', city: 'Dubai', creditDays: 30, creditLimit: '0' })
  await signIn(page, 'aisha'); await go(page, '/#/sales/quotations'); await page.getByTestId('quote-new').or(page.getByTestId('quote-first')).first().click()
  if (await page.getByTestId('qn-mode-direct').isEnabled()) await page.getByTestId('qn-mode-direct').click()
  await page.getByTestId('qn-customer').selectOption(c.id); for (const [sku, qty] of [['LED-12', '6'], [svc, '1']] as const) { await page.getByTestId('line-add-item').selectOption(sku); await page.getByTestId(`qty-${sku}`).fill(qty) }
  await shot(page, 'direct-1-new-quotation'); await page.getByTestId('qn-save').click(); await expect(page.getByTestId('quote-submit')).toBeVisible()
  plain = ((await get(page, '/quotations?full=1')) as unknown as Row[]).find(q => q.customerId === c.id)!; const deals = ((await get(page, '/deals')) as unknown as Row[]).length
  await sell(page, plain, 'direct')
  await signIn(page, 'aisha'); const all = (await get(page, '/deals')) as unknown as Row[]; expect(all.length).toBe(deals); expect(all.some(d => d.customerId === c.id)).toBe(false)
  expect(money.direct).toEqual(money.crm)
})
test('what a role may not do on the screen it may not do on the server; another branch sees none of it', async ({ page }) => {
  for (const [who, refused] of [['yousuf', ['/leads', '/deals', '/crm-messages', '/crm-suggestions']], ['mariam', ['/leads', '/deals', '/activities', '/crm-suggestions']]] as const) {
    await signIn(page, who)
    for (const u of refused) { const r = await page.request.get(`/api${u}`); const rows = r.ok() ? JSON.stringify(await r.json()) : ''; expect(rows.includes(deal.docNo) || rows.includes('Whole Flow Fitout'), `${who} ${u}`).toBe(false) }
    expect((await page.request.post('/api/deals', { data: { title: 'x', customerId: deal.customerId, expectedClose: today(), amount: '1' } })).status()).toBe(403)
    expect((await page.request.post(`/api/quotations/${plain.id}/submit`, { data: {} })).status()).toBeGreaterThanOrEqual(400)
  }
  await signIn(page, 'arjun'); expect((await page.request.post('/api/leads', { data: { name: 'x' } })).status()).toBe(403)
  await signIn(page, 'aisha'); for (const u of ['/crm-setup/suggestions', '/crm-setup/limits']) expect((await page.request.put(`/api${u}`, { data: { on: true } })).status()).toBeGreaterThanOrEqual(400)
})
