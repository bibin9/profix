import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Workflow Studio, step 1C (22 Dec): Process Setup is Workflow Studio, with a Documents list that opens a document's approval
   rules; the older Workflows screen is out of the live build and its address opens Workflow Studio; My Tasks brings every
   approval into one list. Walked as Layla (Owner), Arjun (Finance), Aisha (Sales, Dubai and Abu Dhabi), Yousuf (Warehouse,
   Sharjah), Mariam (HR), Omar (Branch Manager, Dubai) and Hamad (Warehouse, Abu Dhabi). Desktop, tablet, phone and Arabic.
   Screenshots to SHOTS_DIR. The standard flow is put back at the end. */
const PW = 'Profix-e2e-2026', OWN_PW = 'Copper-meadow-2041'
/** Users this file makes; the sample's own users keep the seed password. */
const EMAIL: Record<string, string> = { omar: 'omar.wf@marwacoast.example', hamad: 'hamad.wf@marwacoast.example' }
const mail = (who: string) => EMAIL[who] ?? `${who}@marwacoast.example`, pw = (who: string) => EMAIL[who] ? OWN_PW : PW
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(350); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const ready = (page: Page) => expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(mail(who))
  await page.getByTestId('login-password').fill(pw(who))
  await page.getByTestId('login-submit').click()
  await ready(page)
}
/** The same person through the API only, to raise a document quickly. */
const as = async (page: Page, who: string) => { await page.context().clearCookies(); expect((await page.request.post('/api/auth/login', { data: { email: mail(who), password: pw(who) } })).status()).toBe(200) }
const call = async (page: Page, path: string, data: object = {}, method: 'post' | 'put' = 'post') => { const r = await page.request[method]('/api' + path, { data }); expect(r.status(), `${path}: ${await r.text()}`).toBe(200); return r.json() as Promise<Row> }
const publish = async (page: Page, definition: object, note: string) => { await call(page, '/process/templates/pt-sales/draft', { definition }, 'put'); await call(page, '/process/templates/pt-sales/publish', { note }) }
const toast = (page: Page) => page.locator('.toast').last()
const tasks = async (page: Page) => { await page.goto('/#/reports/approvals'); await page.reload(); await ready(page); await expect(page.getByTestId('pa-table').or(page.locator('[data-testid=proc-approvals] .empty')).first()).toBeVisible() }
const row = (page: Page, no: string) => page.getByTestId(`pa-row-${no}`)
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const T = new Date(Date.now() + 4 * 3600_000).toISOString().slice(0, 10), plus = (n: number) => new Date(Date.parse(T) + n * 86400_000).toISOString().slice(0, 10)
const D: Record<string, Row> = {}

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())

test('setup: a branch manager for Dubai, a storekeeper for Abu Dhabi, stock at Sharjah', async ({ page }) => {
  await as(page, 'layla')
  const have = (await (await page.request.get('/api/users')).json() as Row[]).map(u => u.email)
  for (const [u, name, roleId, branches] of [['omar', 'Omar Farouk', 'branch_manager', ['BR-DXB']], ['hamad', 'Hamad Saeed', 'warehouse', ['BR-AUH']]] as const) {
    if (have.includes(mail(u))) continue
    await as(page, 'layla')
    await call(page, '/users', { email: mail(u), name, roleId, branches, password: 'Temp-pass-2026' })
    await page.context().clearCookies()
    expect((await page.request.post('/api/auth/login', { data: { email: mail(u), password: 'Temp-pass-2026' } })).status()).toBe(200)
    await call(page, '/auth/change-password', { current: 'Temp-pass-2026', next: OWN_PW })
  }
  await as(page, 'layla')
  await call(page, '/adjustments', { wh: 'WH-SHJ', reason: 'found', lines: [{ sku: 'MCB-32', qty: 300, unitCost: 4 }] })
  await page.request.get('/api/process/setup')
})

test('Owner: Workflow Studio is in the same Settings place, the older Workflows screen is gone and its address opens it', async ({ page }) => {
  await signIn(page, 'layla')
  await page.getByTestId('topnav-setup').click()
  await page.getByTestId('snav-rules').click()
  const menu = page.locator('.tn-menu')
  await expect(menu.getByRole('button', { name: 'Workflow Studio', exact: true })).toHaveCount(1)
  for (const gone of ['Workflows', 'Process Setup']) await expect(menu.getByRole('button', { name: gone, exact: true })).toHaveCount(0)
  await shot(page, '1c-01-owner-settings-menu')
  await menu.getByRole('button', { name: 'Workflow Studio', exact: true }).click()
  await expect(page).toHaveURL(/#\/settings\/process/)
  await expect(page.getByRole('heading', { name: 'Workflow Studio' })).toBeVisible()
  for (const old of ['/#/settings/workflows', '/#/settings/workflow-studio']) {
    await page.goto(old); await page.reload()
    await expect(page).toHaveURL(/#\/settings\/process/)
    await expect(page.getByTestId('process-setup')).toBeVisible()
  }
})

test('Owner: the Documents list opens a document’s rules in any flow, counts them, and waits while changes are not saved', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/settings/process')
  const docs = page.getByTestId('ps-docs')
  for (const d of ['quotation', 'sales_order', 'purchase_order', 'transfer', 'sales_return', 'purchase_return']) await expect(docs.getByTestId(`ps-doc-${d}`)).toBeVisible()
  await shot(page, '1c-02-owner-studio-documents')
  await docs.getByTestId('ps-doc-purchase_order').click()
  await expect(page.getByTestId('ps-step-panel')).toBeVisible()
  await expect(page.getByTestId('ps-flow-purchase')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('ps-rules-empty')).toBeVisible(); await expect(page.getByTestId('ps-otherwise')).toHaveCount(0)
  await page.getByTestId('ps-panel-close').click()
  await docs.getByTestId('ps-doc-sales_order').click()
  await page.getByTestId('ps-rule-new').click()
  await page.getByTestId('ps-rule-name').fill('Orders above AED 500')
  await page.getByTestId('ps-c-amountFrom').fill('500')
  await page.getByTestId('ps-level-role-1-finance').check()
  await page.getByTestId('ps-rule-save').click()
  await expect(page.getByTestId('ps-otherwise')).toContainText('Otherwise: no approval is needed.')
  await shot(page, '1c-03-owner-rule-in-panel')
  await page.getByTestId('ps-panel-done').click()
  await expect(docs.getByTestId('ps-doc-sales_order')).toContainText('1')
  await expect(docs.getByTestId('ps-doc-purchase_order')).toBeDisabled() // another flow: save or undo first
  await expect(docs.getByTestId('ps-doc-quotation')).toBeEnabled()
  await shot(page, '1c-04-owner-unsaved-other-flows-wait')
  await page.getByTestId('ps-publish').click()
  await page.getByTestId('ps-publish-note').fill('Orders above 500')
  await page.getByTestId('ps-publish-save').click()
  await expect(toast(page)).toContainText('Published')
  await docs.getByTestId('ps-doc-transfer').click()
  await expect(page.getByTestId('ps-step-panel')).toBeVisible()
  await page.getByTestId('ps-panel-close').click()
  await expect(docs.getByTestId('ps-doc-sales_order')).toContainText('1') // still counted from another flow
  for (const [w, h, n] of [[1100, 800, 'tablet'], [390, 800, 'phone']] as const) {
    await page.setViewportSize({ width: w, height: h }); await page.reload(); await ready(page)
    await expect(page.getByTestId('ps-docs')).toBeVisible()
    expect(await wide(page), n).toBeLessThanOrEqual(0)
    await shot(page, `1c-05-owner-studio-${n}`)
  }
})

test('Finance may look at Workflow Studio, not change it; Sales, Warehouse and HR cannot open it, by its new name either', async ({ page }) => {
  for (const u of ['arjun', 'aisha', 'yousuf', 'mariam']) {
    await signIn(page, u)
    for (const a of ['/#/settings/workflow-studio', '/#/settings/workflows']) {
      await page.goto(a); await page.reload(); await ready(page)
      await expect(page.getByTestId('ps-publish')).toHaveCount(0); await expect(page.getByTestId('ps-save')).toHaveCount(0)
    }
    await expect(page.getByTestId('ps-rule-new')).toHaveCount(0)
  }
  await shot(page, '1c-06-hr-cannot-open-studio')
})

test('each role raises its own document', async ({ page }) => {
  await as(page, 'omar')
  D.mr = await call(page, '/material-requests', { wh: 'WH-DXB-MAIN', neededBy: plus(5), purpose: 'Villa 12 wiring', lines: [{ sku: 'LED-12', qty: 8 }] })
  await as(page, 'hamad')
  D.trq = await call(page, '/transfers/request', { fromWh: 'WH-SHJ', toWh: 'WH-AUH-MUS', reason: 'Site order', neededBy: plus(3), lines: [{ sku: 'MCB-32', qty: 100 }] })
  D.trq = await call(page, `/transfers/${D.trq.id}/submit-request`)
  await as(page, 'mariam')
  D.claim = await call(page, '/expense-claims', { empId: 'e5', lines: [{ account: '6200', description: 'Taxi to customs', amount: '85', withVat: false }] })
  D.leave = await call(page, '/leaves', { empId: 'e5', type: 'Unpaid', from: plus(40), to: plus(46), note: 'Family matter' })
  D.pay = await call(page, '/payroll', { month: T.slice(0, 7) })
  await as(page, 'layla')
  const pr = await call(page, '/projects', { name: 'Marina fit-out', customerId: 'c1', branchId: 'BR-DXB', start: T, end: plus(60), billing: 'fixed', contractValue: '50000', budgetCost: '20000' })
  await as(page, 'mariam')
  D.muster = await call(page, '/musters', { projectId: pr.id, date: T })
  if (!D.muster.workers) await call(page, `/musters/${D.muster.id}/workers`, { empId: 'e3' })
  await call(page, `/musters/${D.muster.id}/submit`)
  await as(page, 'aisha')
  const L = { id: 'a', section: 'Electrical', description: 'Lighting points', unit: 'No', qty: 10, matPer: 1, matRate: 50, wastage: 0, labourHrs: 1, crew: 'Electrician', equipHrs: 0, equipRate: 0 }
  for (const [k, markupPct] of [['thin', 5], ['good', 40]] as const) {
    const e = await call(page, '/estimates', { customerId: 'c1', title: k === 'thin' ? 'Thin margin job' : 'Office lighting', trade: 'mep', branchId: 'BR-DXB' })
    await call(page, `/estimates/${e.id}`, { overheadPct: 12, contingencyPct: 3, markupPct, supply: 'turnkey', validDays: 30, lines: [L], version: e.version }, 'put')
    D[k] = await call(page, `/estimates/${e.id}/submit`)
  }
  D.so = await call(page, '/sales-orders', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 60 }] })
  await call(page, '/approvals', { docType: 'sales_order', docId: D.so.id })
})

test('Finance: one list with orders, requests, claims, payroll, musters and estimates; search and filters; each decided from it', async ({ page }) => {
  await signIn(page, 'arjun')
  await tasks(page)
  await expect(page.getByRole('heading', { name: 'My Tasks' })).toBeVisible()
  for (const no of [D.so.docNo, D.mr.docNo, D.claim.no, D.pay.docNo, D.muster.no, D.good.no]) await expect(row(page, no)).toBeVisible()
  for (const no of [D.leave.docNo, D.trq.docNo, D.thin.no]) await expect(row(page, no)).toHaveCount(0) // HR's, Sharjah's and the Owner's to decide
  const n = Number((await page.getByTestId('pa-count-mine').textContent())!.replace(/\D/g, ''))
  expect(await page.locator('[data-testid^=pa-row-]').count()).toBe(n)
  await shot(page, '1c-10-finance-to-approve')
  // only the steps each document really has
  await expect(page.getByTestId(`pa-back-${D.so.docNo}`)).toBeVisible(); await expect(page.getByTestId(`pa-back-${D.mr.docNo}`)).toHaveCount(0)
  await expect(page.getByTestId(`pa-reject-${D.good.no}`)).toHaveCount(0); await expect(page.getByTestId(`pa-approve-${D.pay.docNo}`)).toHaveCount(0)
  // search matches text anywhere; filters narrow; an empty result offers to clear them
  await page.getByTestId('pa-find').fill('customs')
  await expect(page.locator('[data-testid^=pa-row-]')).toHaveCount(1); await expect(row(page, D.claim.no)).toBeVisible()
  await shot(page, '1c-11-finance-search')
  await page.getByTestId('pa-find').fill(''); await page.getByTestId('pa-doc').selectOption('Material request')
  await expect(row(page, D.mr.docNo)).toBeVisible(); await expect(row(page, D.claim.no)).toHaveCount(0)
  await page.getByTestId('pa-late').check()
  await shot(page, '1c-12-finance-nothing-matches')
  await page.getByTestId('pa-clear').click()
  await expect(row(page, D.claim.no)).toBeVisible()
  // material request: looked at in the side panel, rejected with a reason
  await page.getByTestId(`pa-open-${D.mr.docNo}`).click()
  await expect(page.getByTestId('pa-review')).toContainText('Villa 12 wiring'); await expect(page.getByTestId('pa-review-lines')).toContainText('LED-12')
  await shot(page, '1c-13-finance-material-request-panel')
  await page.getByTestId('pa-review-reject').click()
  await expect(page.getByTestId('pa-reason-save')).toBeDisabled()
  await page.getByTestId('pa-reason').fill('Use the stock in Sharjah')
  // the popup is over the side panel, so its Cancel can be clicked
  await shot(page, '1c-14-finance-reject-reason')
  await page.locator('.modal').getByRole('button', { name: 'Cancel' }).click({ timeout: 3000 })
  await page.getByTestId('pa-review-reject').click()
  await page.getByTestId('pa-reason').fill('Use the stock in Sharjah')
  await page.getByTestId('pa-reason-save').click()
  await expect(toast(page)).toContainText(`${D.mr.docNo} rejected`)
  await expect(page.getByTestId('pa-review')).toHaveCount(0); await expect(row(page, D.mr.docNo)).toHaveCount(0)
  // claim: opened in its own panel, then approved on the row
  await page.getByTestId(`pa-open-${D.claim.no}`).click()
  await expect(page.locator('.drawer').last()).toContainText('Taxi to customs')
  await page.keyboard.press('Escape')
  await page.getByTestId(`pa-approve-${D.claim.no}`).click()
  await expect(toast(page)).toContainText(`${D.claim.no} approved`); await expect(row(page, D.claim.no)).toHaveCount(0)
  // the muster before the payroll: an approved payroll locks that month's attendance
  await page.getByTestId(`pa-approve-${D.muster.no}`).click()
  await expect(row(page, D.muster.no)).toHaveCount(0)
  // payroll: only after its figures are seen
  await page.getByTestId(`pa-review-${D.pay.docNo}`).click()
  await expect(page.getByTestId('pa-review')).toContainText('Net to pay'); await expect(page.getByTestId('pa-review')).toContainText('Approving books the salaries')
  await shot(page, '1c-15-finance-payroll-review')
  await page.getByTestId('pa-review-approve').click()
  await expect(toast(page)).toContainText(`${D.pay.docNo} approved`); await expect(row(page, D.pay.docNo)).toHaveCount(0)
  // the order goes back to its maker
  await page.getByTestId(`pa-back-${D.so.docNo}`).click()
  await page.getByTestId('pa-reason').fill('Check the price of the lamps')
  await page.getByTestId('pa-reason-save').click()
  await expect(row(page, D.so.docNo)).toHaveCount(0)
  await page.getByTestId('pa-tab-done').click()
  for (const no of [D.so.docNo, D.mr.docNo, D.claim.no, D.pay.docNo, D.muster.no]) await expect(row(page, no)).toBeVisible()
  await expect(page.locator('[data-testid^=pa-approve-]')).toHaveCount(0)
  await shot(page, '1c-16-finance-done')
})

test('Sales: what came back is in Returned to me with the reason; it opens to be changed; sent again it leaves the tab', async ({ page }) => {
  await signIn(page, 'aisha')
  await tasks(page)
  await expect(page.getByTestId('pa-count-returned')).toHaveText(' (1)')
  await page.getByTestId('pa-tab-returned').click()
  await expect(row(page, D.so.docNo)).toContainText('Check the price of the lamps')
  await shot(page, '1c-20-sales-returned')
  await page.getByTestId(`pa-fix-${D.so.docNo}`).click()
  const d = page.locator('.drawer').last()
  await expect(d).toContainText(D.so.docNo)
  await shot(page, '1c-21-sales-open-and-change')
  await d.getByTestId('proc-submit').click()
  await expect(toast(page)).toBeVisible()
  for (let k = 0; k < 4 && await page.locator('.drawer').count(); k++) await page.keyboard.press('Escape')
  await expect(row(page, D.so.docNo)).toHaveCount(0)
  await page.getByTestId('pa-tab-sent').click()
  await expect(row(page, D.so.docNo)).toHaveCount(2) // each round is kept, the newest first
  await expect(row(page, D.so.docNo).first()).toContainText('Waiting'); await expect(row(page, D.so.docNo).last()).toContainText('Sent back')
  await expect(row(page, D.good.no)).toBeVisible()
  await expect(page.getByTestId(`pa-withdraw-${D.so.docNo}`)).toBeVisible(); await expect(page.getByTestId(`pa-withdraw-${D.good.no}`)).toHaveCount(0)
  await shot(page, '1c-22-sales-sent')
  await page.getByTestId('pa-tab-all').click()
  for (const no of [D.claim.no, D.pay.docNo, D.leave.docNo]) await expect(row(page, no)).toHaveCount(0) // no salaries or claims for Sales
})

test('Sharjah warehouse, on a phone: only its transfer request; Review opens it and part of it is approved', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'yousuf')
  await tasks(page)
  await expect(row(page, D.trq.docNo)).toContainText('100 × MCB-32')
  await expect(page.locator('[data-testid^=pa-row-]')).toHaveCount(1)
  expect(await wide(page)).toBeLessThanOrEqual(0)
  const review = (await page.getByTestId(`pa-review-${D.trq.docNo}`).boundingBox())! // the button is on the screen, not scrolled off to the side
  expect(review.x + review.width).toBeLessThanOrEqual(390)
  await row(page, D.trq.docNo).scrollIntoViewIfNeeded()
  await shot(page, '1c-30-warehouse-phone')
  await page.getByTestId(`pa-review-${D.trq.docNo}`).click()
  const d = page.locator('.drawer').last()
  await d.getByTestId('trq-approve').click()
  const pop = page.getByTestId('trq-approve-popup')
  await expect(pop.getByTestId('trq-src-MCB-32')).not.toHaveText('…')
  await pop.getByTestId('trq-qty-MCB-32').fill('80')
  await pop.getByRole('textbox').last().fill('Keep some for our site')
  await shot(page, '1c-31-warehouse-part-approval')
  await pop.getByTestId('trq-approve-save').click()
  await expect(pop).toHaveCount(0)
  for (let k = 0; k < 4 && await page.locator('.drawer').count(); k++) await page.keyboard.press('Escape')
  await expect(row(page, D.trq.docNo)).toHaveCount(0)
  await expect(page.getByText('Nothing is waiting for you')).toBeVisible()
  await shot(page, '1c-32-warehouse-nothing-left')
  await signIn(page, 'hamad') // the asking branch follows it, and never had it to approve
  await tasks(page)
  await expect(row(page, D.trq.docNo)).toHaveCount(0)
  await page.getByTestId('pa-tab-sent').click()
  await expect(row(page, D.trq.docNo)).toContainText('Approved')
})

test('Dubai branch manager: approves the estimate, never the material request they raised, and sees no other branch', async ({ page }) => {
  await signIn(page, 'omar')
  await tasks(page)
  await expect(row(page, D.good.no)).toBeVisible(); await expect(row(page, D.thin.no)).toHaveCount(0)
  await page.getByTestId(`pa-open-${D.good.no}`).click()
  await expect(page.getByTestId('pa-review-lines')).toContainText('Lighting points')
  await shot(page, '1c-40-branch-manager-estimate')
  await page.getByTestId('pa-review-approve').click()
  await expect(row(page, D.good.no)).toHaveCount(0)
  await page.getByTestId('pa-tab-all').click()
  await expect(row(page, D.mr.docNo)).toContainText('Use the stock in Sharjah')
  await expect(row(page, D.trq.docNo)).toHaveCount(0); await expect(row(page, D.pay.docNo)).toHaveCount(0)
  await shot(page, '1c-41-branch-manager-all')
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await wide(page)).toBeLessThanOrEqual(0)
  await row(page, D.mr.docNo).scrollIntoViewIfNeeded()
  await shot(page, '1c-42-branch-manager-all-phone')
})

test('HR decides leave from the list and follows the claim, payroll and muster they sent', async ({ page }) => {
  await signIn(page, 'mariam')
  await tasks(page)
  await page.getByTestId(`pa-open-${D.leave.docNo}`).click()
  await expect(page.getByTestId('pa-review')).toContainText('Family matter')
  await shot(page, '1c-50-hr-leave-panel')
  await page.getByTestId('pa-review-approve').click()
  await expect(toast(page)).toContainText(`${D.leave.docNo} approved`)
  await page.getByTestId('pa-tab-sent').click()
  for (const no of [D.claim.no, D.pay.docNo, D.muster.no]) await expect(row(page, no)).toContainText('Approved')
  await shot(page, '1c-51-hr-sent')
})

test('Owner: the thin margin estimate waits for them; the menu shows how many wait; Arabic reads right to left', async ({ page }) => {
  await signIn(page, 'layla')
  await page.getByTestId('topnav-transactions').click()
  await expect(page.getByTestId('tnav-approvals')).toContainText('My Tasks')
  await expect(page.getByTestId('tnav-approvals-n')).toHaveText(/^\d+$/)
  await shot(page, '1c-60-owner-menu-count')
  await page.getByTestId('tnav-approvals').click()
  await expect(row(page, D.thin.no)).toContainText('under the 15% minimum')
  await expect(page.getByTestId('pa-delegate-new')).toBeVisible()
  await shot(page, '1c-61-owner-to-approve')
  await page.getByTestId('lang-toggle').first().click()
  await expect(page.getByTestId('pa-tab-mine')).toContainText('بانتظار موافقتي')
  await expect(page.getByRole('heading', { name: 'مهامي' })).toBeVisible()
  expect(await wide(page)).toBeLessThanOrEqual(0)
  await shot(page, '1c-62-owner-arabic-tasks')
  await page.goto('/#/settings/process')
  await expect(page.getByTestId('ps-docs')).toContainText('المستندات')
  await shot(page, '1c-63-owner-arabic-studio')
  await page.getByTestId('lang-toggle').first().click()
  await page.goto('/#/reports/approvals')
  await page.getByTestId(`pa-approve-${D.thin.no}`).click()
  await expect(row(page, D.thin.no)).toHaveCount(0)
  await publish(page, {}, 'Standard flow after the Workflow Studio 1C tests')
})
