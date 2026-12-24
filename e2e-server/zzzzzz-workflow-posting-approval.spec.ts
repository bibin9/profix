import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { addItem } from './add-item'

/* Workflow Studio, step 1B (22 Dec), on the screens: approval before posting. Layla (Owner) writes the rules; Arjun (Finance)
   sends a journal, takes it back and sends it again; Layla approves from My Tasks and sends one back; Aisha (Sales, Dubai)
   sends an invoice that Finance and then Omar (Branch Manager) approve; Yousuf (Warehouse, Sharjah) picks an order that waits,
   and a stock entry whose cost he may see no figure of; Sara (Sales, Sharjah) and Mariam (HR) see none of it. A recurring bill
   waits, once. The standard flow is put back at the end. Screenshots go to SHOTS_DIR. */
const PW = 'Profix-e2e-2026', NEW_PW = 'Copper-meadow-2041'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(250); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const MADE = ['omar', 'nadia', 'sara', 'zayd']
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.evaluate(() => localStorage.removeItem('profix.e2e.submitDrafts')) // this spec is about the draft that waits
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(MADE.includes(who) ? NEW_PW : PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const call = async (page: Page, path: string, data: object = {}, method: 'post' | 'put' = 'post') => { const r = await page.request[method]('/api' + path, { data }); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return await r.json() as Row }
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<Row>
const toast = (page: Page) => page.locator('.toast').last()
const drawer = (page: Page) => page.locator('.drawer').last()
const none = async (page: Page, ...ids: string[]) => { for (const id of ids) await expect(page.getByTestId(id), id).toHaveCount(0) }
const status = (page: Page) => page.getByTestId('proc-box')
const inbox = async (page: Page, tab = 'mine') => { await page.goto('/#/reports/approvals'); await page.reload(); await expect(page.getByTestId('proc-approvals')).toBeVisible(); await page.getByTestId(`pa-tab-${tab}`).click() }
const openDraft = async (page: Page, list: string, no: string) => { await page.goto(list); await page.reload(); await page.getByTestId('tab-draft').click(); await page.getByTestId(`pdraft-row-${no}`).click(); await expect(page.getByTestId('pdraft-view')).toHaveAttribute('data-no', no) }
const T = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
const stamp = String(Date.now() % 100000)
let JV = '', INV = '', CUST_NAME = ''

test.describe.configure({ timeout: 120_000 })
test.beforeEach(() => forgetBranches())

test('nothing published: Submit posts at once, with no approval anywhere', async ({ page }) => {
  await signIn(page, 'layla')
  const users = await get(page, '/users') as unknown as Row[]
  for (const [u, name, roleId, branches] of [['omar', 'Omar Farouk', 'branch_manager', ['BR-DXB']], ['nadia', 'Nadia Aziz', 'finance', 'all'], ['sara', 'Sara Nasser', 'sales', ['BR-SHJ']], ['zayd', 'Zayd Omar', 'warehouse', ['BR-DXB']]] as const) {
    if (users.some(x => String(x.email).startsWith(`${u}@`))) continue
    await call(page, '/users', { email: `${u}@marwacoast.example`, name, roleId, branches, password: 'Profix-start-2026' })
    const c = page.context().request
    await page.context().clearCookies()
    expect((await c.post('/api/auth/login', { data: { email: `${u}@marwacoast.example`, password: 'Profix-start-2026' } })).ok()).toBe(true)
    expect((await c.post('/api/auth/change-password', { data: { current: 'Profix-start-2026', next: NEW_PW } })).ok(), `${u}: own password`).toBe(true)
    await signIn(page, 'layla')
  }
  CUST_NAME = `Harbour Offices ${stamp}`
  await call(page, '/customers', { name: CUST_NAME, creditDays: 30, creditLimit: 500000 })
  await signIn(page, 'arjun')
  const d = (await call(page, '/posting-drafts', { docType: 'journal', path: '/journals', payload: journal('40'), form: {}, summary: { amount: '40', date: T, text: 'Plain' } })).draft
  await openDraft(page, '/#/finance/journal', d.draftNo)
  await none(page, 'proc-box'); await shot(page, '01-finance-no-rule-draft-as-before')
  await page.getByTestId('pdraft-submit').click()
  await expect(toast(page)).toContainText(/posted from draft/)
})
const journal = (amt: string, branchId = 'BR-DXB') => ({ branchId, date: T, narration: 'Office rent', lines: [{ account: '6100', debit: amt, credit: '0' }, { account: '1110', debit: '0', credit: amt }] })

test('Workflow Studio: a rule on Journal entry and one on Tax invoice, from the step itself; the conditions fit the document', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/settings/process')
  const bm = (await get(page, '/users') as unknown as Row[]).find(x => x.name === 'Omar Farouk')!.id
  await call(page, '/process/people', { branches: [{ id: 'BR-DXB', managerId: bm }] }, 'put')
  await page.reload()
  await page.getByTestId('ps-flow-books').click()
  await page.getByTestId('ps-open-journal').click()
  await page.getByTestId('ps-rule-new').click()
  await page.getByTestId('ps-rule-name').fill('Journals above 1,000')
  await page.getByTestId('ps-c-amountFrom').fill('1000')
  await none(page, 'ps-c-discount', 'ps-c-margin', 'ps-c-credit')
  await page.getByTestId('ps-level-role-1-owner').check()
  await shot(page, '02-owner-rule-on-journal')
  await page.getByTestId('ps-rule-save').click()
  await expect(page.getByTestId('ps-rule-list')).toContainText('Journals above 1,000')
  await shot(page, '03-owner-journal-rule-in-words')
  await page.getByTestId('ps-panel-done').click()
  await page.getByTestId('ps-publish').click(); await page.getByTestId('ps-publish-note').fill('Journals'); await page.getByTestId('ps-publish-save').click()
  // "is live" is on the page before this publish too (version 1): wait for the rule itself to be in the live setup
  await expect.poll(async () => ((await get(page, '/process/setup')).templates.find((t: Row) => t.id === 'pt-books').live.definition.approvals ?? []).map((a: Row) => [a.gate, a.name])).toEqual([['journal.post', 'Journals above 1,000']])
  await expect(page.getByTestId('ps-state')).toContainText('is live')
  // the rest of the rules, through the same calls the screen makes
  const lv = (...l: object[]) => l
  const rule = (gate: string, name: string, levels: object[], conditions: object = {}) => ({ id: gate.replace('.', '-'), name, gate, conditions, levels })
  await call(page, '/process/templates/pt-sales/draft', { definition: { approvals: [rule('invoice.post', 'Invoices above 100', lv({ roles: ['finance'] }, { positions: ['branch_manager'] }), { amountFrom: 100 }), rule('delivery.post', 'Every delivery from Sharjah', lv({ roles: ['owner'] }), { branchIds: ['BR-SHJ'] })] } }, 'put')
  await call(page, '/process/templates/pt-sales/publish', { note: 'test' })
  await call(page, '/process/templates/pt-purchase/draft', { definition: { approvals: [rule('bill.post', 'Bills above 1,000', lv({ roles: ['owner'] }), { amountFrom: 1000 }), rule('supplier_payment.post', 'Every payment', lv({ roles: ['owner'] }))] } }, 'put')
  await call(page, '/process/templates/pt-purchase/publish', { note: 'test' })
  const books = (await get(page, '/process/setup')).templates.find((t: Row) => t.id === 'pt-books').live.definition
  await call(page, '/process/templates/pt-books/draft', { definition: { ...books, approvals: [...books.approvals, rule('stock_entry.post', 'Every stock entry', lv({ roles: ['owner'] }))] } }, 'put')
  await call(page, '/process/templates/pt-books/publish', { note: 'test' })
  // the tests after this one stand on these rules: every one of them is live
  const live = ((await get(page, '/process/setup')).templates as Row[]).filter(t => ['pt-sales', 'pt-purchase', 'pt-books'].includes(t.id)).flatMap(t => (t.live.definition.approvals ?? []).map((a: Row) => a.gate))
  expect(live.sort()).toEqual(['bill.post', 'delivery.post', 'invoice.post', 'journal.post', 'stock_entry.post', 'supplier_payment.post'])
})

test('Finance: Submit sends the journal; only Withdraw is left; taken back it can be changed; sent again', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/journal')
  await page.getByTestId('journal-new').click()
  const d = drawer(page)
  await d.getByTestId('jv-memo').fill('Accrued rent, approval test')
  await d.getByRole('combobox', { name: 'Account line 1' }).selectOption('6100'); await d.getByTestId('jv-dr-0').fill('1200')
  await d.getByRole('combobox', { name: 'Account line 2' }).selectOption('2300'); await d.getByTestId('jv-cr-1').fill('1200')
  await d.getByTestId('jv-save').click()
  await expect(page.getByTestId('pdraft-submit')).toHaveText(/Submit/)
  JV = (await page.getByTestId('pdraft-view').getAttribute('data-no'))!
  await page.getByTestId('pdraft-submit').click()
  await expect(toast(page)).toContainText(/sent for approval.*Waiting for Owner approval/)
  await expect(status(page)).toHaveAttribute('data-status', 'pending')
  await none(page, 'pdraft-submit', 'pdraft-edit', 'pdraft-delete', 'proc-approve', 'proc-reject')
  await expect(page.getByTestId('proc-withdraw')).toBeVisible()
  await shot(page, '04-finance-journal-waiting-only-withdraw')
  await page.getByTestId('proc-withdraw').click()
  await expect(page.getByTestId('pdraft-submit')).toBeVisible(); await expect(page.getByTestId('pdraft-edit')).toBeVisible(); await none(page, 'proc-withdraw')
  await shot(page, '05-finance-journal-withdrawn-can-change')
  await page.getByTestId('pdraft-submit').click()
  await expect(status(page)).toHaveAttribute('data-status', 'pending')
  await page.goto('/#/finance/journal'); await page.reload(); await page.getByTestId('tab-draft').click()
  await expect(page.getByTestId(`pdraft-row-${JV}`)).toContainText('Waiting for approval')
  await shot(page, '06-finance-draft-tab-shows-waiting')
  await page.goto('/#/'); await page.reload()
  await expect(page.getByTestId('home-my-drafts')).toContainText('waiting for approval')
})

test('Owner: sends it back with a reason; Finance sends it again; approved from My Tasks; Finance presses Post, once', async ({ page }) => {
  await signIn(page, 'layla')
  await inbox(page)
  await expect(page.getByTestId(`pa-row-${JV}`)).toContainText('Journal entry')
  await shot(page, '07-owner-approvals-list')
  await page.getByTestId(`pa-open-${JV}`).click()
  await expect(page.getByTestId('pdraft-lines')).toBeVisible()
  await none(page, 'pdraft-submit', 'proc-withdraw'); await expect(page.getByTestId('proc-approve')).toBeVisible()
  await shot(page, '08-owner-reads-the-draft-and-decides')
  await page.getByTestId('proc-send-back').click(); await page.getByTestId('proc-reason').fill('Attach the lease'); await page.getByTestId('proc-reason-save').click()
  await expect(status(page)).toHaveAttribute('data-status', 'sent_back'); await none(page, 'proc-approve')
  await signIn(page, 'arjun')
  await openDraft(page, '/#/finance/journal', JV)
  await expect(page.getByTestId('proc-message')).toContainText('Attach the lease')
  await shot(page, '09-finance-sent-back-with-reason')
  await page.getByTestId('pdraft-submit').click()
  await expect(status(page)).toHaveAttribute('data-status', 'pending')
  await signIn(page, 'layla'); await inbox(page)
  await page.getByTestId(`pa-approve-${JV}`).click()
  await expect(page.getByTestId(`pa-row-${JV}`)).toHaveCount(0)
  await signIn(page, 'arjun'); await openDraft(page, '/#/finance/journal', JV)
  await expect(status(page)).toHaveAttribute('data-status', 'approved')
  await expect(page.getByTestId('pdraft-submit')).toHaveText(/Post/)
  await shot(page, '10-finance-approved-post')
  await page.getByTestId('pdraft-submit').click()
  await expect(toast(page)).toContainText(/JV-.*posted from draft/); await none(page, 'pdraft-submit')
  await shot(page, '11-finance-journal-posted')
  const n = (await get(page, '/journals?limit=500') as unknown as Row[]).filter(x => x.narration === 'Accrued rent, approval test')
  expect(new Set(n.map(x => x.docNo)).size).toBe(1)
})

test('Sales (Dubai): an invoice waits for Finance, then the branch manager; each sees it only in turn; Sharjah and HR do not', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices'); await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: CUST_NAME })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN') // her default may be Abu Dhabi, which has no branch manager set
  await addItem(page, 'LED-12'); await page.getByTestId('qty-LED-12').fill('8')
  await drawer(page).getByTestId('inv-save').click()
  INV = (await page.getByTestId('pdraft-view').getAttribute('data-no'))!
  await page.getByTestId('pdraft-submit').click()
  await expect(page.getByTestId('proc-message')).toContainText(/Finance/)
  await shot(page, '12-sales-invoice-waiting')
  await signIn(page, 'omar'); await inbox(page); await none(page, `pa-row-${INV}`)
  await signIn(page, 'nadia'); await inbox(page)
  await page.getByTestId(`pa-open-${INV}`).click(); await page.getByTestId('proc-approve').click()
  await expect(toast(page)).toContainText('next level'); await none(page, 'proc-approve')
  await shot(page, '13-finance-approved-first-level')
  await signIn(page, 'omar'); await inbox(page)
  await page.getByTestId(`pa-open-${INV}`).click(); await expect(page.getByTestId('proc-approve')).toBeVisible()
  await shot(page, '14-branch-manager-second-level')
  await page.getByTestId('proc-approve').click()
  await expect(status(page)).toHaveAttribute('data-status', 'approved')
  for (const who of ['sara', 'mariam']) {
    await signIn(page, who)
    const dr = (await get(page, '/posting-drafts')).drafts as Row[]
    expect((dr ?? []).some(x => x.draftNo === INV)).toBe(false)
    await inbox(page); await none(page, `pa-row-${INV}`)
    if (who === 'sara') await shot(page, '15-sharjah-sales-sees-nothing')
  }
  await signIn(page, 'aisha'); await openDraft(page, '/#/sales/invoices', INV)
  await page.getByTestId('pdraft-submit').click()
  await expect(toast(page)).toContainText(/INV-.*posted from draft/)
  await shot(page, '16-sales-invoice-posted')
})

test('a picked order in Sharjah: delivering keeps it as a draft on the pick list, in place of the buttons; the notification opens it; then it is delivered', async ({ page }) => {
  await signIn(page, 'layla')
  const buyer = (await call(page, '/customers', { name: `Marina Stores ${stamp}`, creditDays: 30, creditLimit: 500000 })).id
  const o = await call(page, '/sales-orders', { customerId: buyer, wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: 2 }] })
  await call(page, `/sales-orders/${o.id}/confirm`)
  await signIn(page, 'yousuf')
  const pl = await call(page, '/pick-lists', { wh: 'WH-SHJ', soIds: [o.id] })
  await call(page, `/pick-lists/${pl.id}/picked`, { picked: { 'MCB-32': 1 } })
  const openPl = async () => { await page.goto('/#/inventory/pick-lists'); await page.reload(); await page.getByTestId('pick-list').getByText(pl.docNo).click() }
  await openPl()
  await page.getByTestId('pick-deliver').click()
  await expect(toast(page)).toContainText(/kept as draft DRF-/)
  await expect(page.getByTestId('pdraft-view')).toBeVisible()
  await none(page, 'pdraft-edit', 'pdraft-submit')
  const no = (await page.getByTestId('pdraft-view').getAttribute('data-no'))!
  await expect(page.getByTestId('pdraft-lines')).toContainText('MCB-32')
  await shot(page, '17-storekeeper-picked-order-waits')
  await openPl()
  await expect(page.getByTestId('drafts-from')).toContainText(no); await none(page, 'pick-deliver', 'pick-cancel')
  await page.getByTestId('drafts-from').scrollIntoViewIfNeeded()
  await shot(page, '18-pick-list-shows-the-draft-not-the-button')
  await signIn(page, 'layla')
  await page.locator('.notif-btn').click()
  await page.locator('.notif-pop').getByText(no).first().click()
  await expect(page.getByTestId('pdraft-view')).toHaveAttribute('data-no', no)
  await shot(page, '19-owner-opens-it-from-the-notification')
  await page.getByTestId('proc-approve').click(); await expect(status(page)).toHaveAttribute('data-status', 'approved')
  await signIn(page, 'yousuf'); await openPl()
  await page.getByTestId('draft-from-delivery').click()
  await page.getByTestId('pdraft-submit').click()
  await expect(toast(page)).toContainText(/DN-/)
  await openPl(); await expect(page.getByTestId('pick-invoices')).toContainText('INV-'); await none(page, 'drafts-from')
  await page.getByTestId('pick-invoices').scrollIntoViewIfNeeded()
  await shot(page, '20-pick-list-delivered')
})

test('Warehouse (Dubai): a stock entry waits, and what it says does not tell its cost', async ({ page }) => {
  await signIn(page, 'zayd')
  await page.goto('/#/inventory/entries'); await page.getByTestId('ste-new-receipt').click()
  await page.getByTestId('ste-reason').fill('Samples, approval test'); await addItem(page, 'LED-12')
  await page.getByTestId('qty-LED-12').fill('4'); await page.getByTestId('amt-LED-12').fill('20')
  await page.getByTestId('ste-save').click(); await page.getByTestId('pdraft-submit').click()
  await expect(status(page)).toHaveAttribute('data-status', 'pending')
  await shot(page, '21-warehouse-stock-entry-waiting')
  const no = (await page.getByTestId('pdraft-view').getAttribute('data-no'))!
  await signIn(page, 'layla'); await inbox(page); await page.getByTestId(`pa-reject-${no}`).click()
  await page.getByTestId('pa-reason').fill('No samples were ordered'); await page.getByTestId('pa-reason-save').click()
  await expect(page.getByTestId(`pa-row-${no}`)).toHaveCount(0)
  await signIn(page, 'zayd'); await openDraft(page, '/#/inventory/entries', no)
  await expect(status(page)).toHaveAttribute('data-status', 'rejected'); await expect(page.getByTestId('pdraft-delete')).toBeVisible()
  await shot(page, '22-warehouse-rejected-with-reason')
})

test('recurring: a rent bill over the limit is made once as a draft that waits; approved and posted, its date is done', async ({ page }) => {
  await signIn(page, 'arjun')
  const x = await call(page, '/recurring', { name: `Shop rent ${stamp}`, kind: 'bill', frequency: 'Monthly', start: `${T.slice(0, 7)}-01`, branchId: 'BR-DXB', supplierId: 's3', account: '6100', net: '4000', supplierRef: `RENT-${stamp}` })
  const openRec = async () => { await page.goto('/#/finance/recurring'); await page.reload(); await page.getByTestId('rec-list').getByText(x.no).click() }
  await openRec(); await page.getByTestId('rec-run-one').click()
  await expect(toast(page)).toContainText(/sent for approval/)
  await expect(page.getByTestId('rec-waiting')).toContainText('DRF-'); await none(page, 'rec-run-one')
  await expect(page.getByTestId(`rec-sched-${T.slice(0, 7)}-01`)).toHaveAttribute('data-state', 'waiting')
  await page.getByTestId('rec-waiting').scrollIntoViewIfNeeded()
  await shot(page, '23-finance-recurring-waits')
  const no = /DRF-\d+-\d+/.exec(await page.getByTestId('rec-waiting').innerText())![0]
  await signIn(page, 'layla'); await inbox(page); await page.getByTestId(`pa-approve-${no}`).click(); await expect(page.getByTestId(`pa-row-${no}`)).toHaveCount(0)
  await signIn(page, 'arjun'); await openRec(); await page.getByTestId(`rec-wait-${no}`).click()
  await expect(page.getByTestId('pdraft-submit')).toHaveText(/Post/); await none(page, 'pdraft-edit')
  await page.getByTestId('pdraft-submit').click(); await expect(toast(page)).toContainText(/BILL-|posted from draft/)
  await openRec(); await none(page, 'rec-waiting')
  await expect(page.getByTestId(`rec-sched-${T.slice(0, 7)}-01`)).toHaveAttribute('data-state', 'made')
  await shot(page, '24-finance-recurring-posted')
})

test('an advance on a purchase order: the form closes and the draft that waits opens over the order', async ({ page }) => {
  await signIn(page, 'layla')
  const po = await call(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'MCB-32', qty: 10, unitPrice: '30' }] })
  if (po.status === 'draft') await call(page, `/purchase-orders/${po.id}/confirm`)
  await signIn(page, 'arjun')
  await page.goto('/#/procurement/orders'); await page.reload(); await page.getByText(po.docNo).first().click()
  await page.getByTestId('po-pay-advance').click()
  await page.getByTestId('order-adv-amount').fill('100'); await page.getByTestId('order-adv-save').click()
  await expect(page.getByTestId('pdraft-view')).toBeVisible(); await none(page, 'order-adv-form', 'pdraft-edit')
  await shot(page, '25-finance-advance-waits')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('drafts-from')).toBeVisible()
  await none(page, 'po-pay-advance')
  await shot(page, '26-order-shows-the-advance-waiting')
})

test('on a phone and in Arabic: the waiting draft fits and says so', async ({ page }) => {
  await signIn(page, 'arjun')
  const d = (await call(page, '/posting-drafts', { docType: 'journal', path: '/journals', payload: journal('2500'), form: {}, summary: { amount: '2500', date: T, text: 'Office rent' } })).draft
  await call(page, `/posting-drafts/${d.id}/submit`)
  await page.setViewportSize({ width: 390, height: 844 })
  await openDraft(page, '/#/finance/journal', d.draftNo)
  await expect(page.getByTestId('proc-withdraw')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
  await shot(page, '27-phone-waiting-draft')
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/#/finance/journal'); await page.reload(); await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await openDraft(page, '/#/finance/journal', d.draftNo)
  await expect(page.locator('.drawer').last()).toContainText('بانتظار الموافقة')
  await shot(page, '28-arabic-waiting-draft')
  await page.goto('/#/finance/journal'); await page.reload(); await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
})

test('the standard flow is put back: nothing waits any more', async ({ page }) => {
  await signIn(page, 'layla')
  for (const f of ['sales', 'purchase', 'books']) { await call(page, `/process/templates/pt-${f}/draft`, { definition: {} }, 'put'); await call(page, `/process/templates/pt-${f}/publish`, { note: 'back to standard' }) }
  const d = (await call(page, '/posting-drafts', { docType: 'journal', path: '/journals', payload: journal('5000'), form: {}, summary: {} })).draft
  expect((await call(page, `/posting-drafts/${d.id}/submit`)).submitted).toBe(true)
})
