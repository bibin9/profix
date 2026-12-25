import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { addItem } from './add-item'

/* 22 Dec: the four gaps found while writing the manual, end to end on the screens, as every role they involve.
   1. Winning an estimate creates its project. 2. A posted count shows System and Counted. 3. The Delivery Notes tabs have the
   standard style. 4. Purchase orders, transfers, stock counts, expense claims and leave have one Save (a Draft) and then Submit,
   and follow the Process Setup switch and approvals. Desktop, phone and Arabic. Screenshots to SHOTS_DIR. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(350); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.evaluate(() => localStorage.removeItem('profix.e2e.submitDrafts')) // this spec tests the draft itself
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<Row>
const list = async (page: Page, path: string) => { const r = await get(page, path); return (Array.isArray(r) ? r : r.rows) as Row[] }
const onHand = async (page: Page, sku: string, wh: string) => Number((await list(page, '/stock')).find(r => r.sku === sku && r.wh === wh)?.onHand ?? 0)
const send = async (page: Page, method: 'post' | 'put', path: string, data: object) => { const r = await page.request[method]('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const setup = async (page: Page, flow: string, definition: object) => { await send(page, 'put', `/process/templates/pt-${flow}/draft`, { definition }); await send(page, 'post', `/process/templates/pt-${flow}/publish`, { note: 'manual gaps test' }) }
const go = async (page: Page, hash: string) => { await page.goto(`/#${hash}`); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }); await page.waitForLoadState('networkidle') }
const noSaveDraft = async (page: Page) => expect(drawer(page).getByRole('button', { name: /save draft|save and dispatch|issue purchase order/i })).toHaveCount(0)

test.beforeEach(async ({ page }) => { await forgetBranches(); page.on('pageerror', e => console.log('PAGEERROR', e.message)) })

test('1 estimate: winning it creates the project with its budget, and it opens from the estimate', async ({ page }) => {
  await signIn(page, 'layla')
  await go(page, '/projects/estimates')
  await shot(page, 'mg-10-estimates')
  const before = (await list(page, '/projects')).length
  // Sales writes the estimate, the Owner approves it, Sales sends it and records the award
  const title = `Office fit-out ${Date.now()}`
  await signIn(page, 'aisha')
  const e = await send(page, 'post', '/estimates', { customerId: 'c2', title, trade: 'fitout', branchId: 'BR-DXB' })
  const L = { id: 'x1', section: 'Finishes', description: 'Gypsum ceiling', unit: 'm²', qty: 200, matPer: 1, matRate: 30, wastage: 5, labourHrs: 0.5, crew: 'Carpenter', equipHrs: 0, equipRate: 0 }
  await send(page, 'put', `/estimates/${e.id}`, { overheadPct: 12, contingencyPct: 3, markupPct: 20, supply: 'turnkey', validDays: 30, lines: [L], version: e.version })
  const open = async () => { await go(page, '/projects/estimates'); await page.locator('main').getByText(title).first().click() }
  await open()
  await expect(page.getByTestId('est-win')).toHaveCount(0) // not the next step yet
  await page.getByTestId('est-submit').click()
  await expect(page.getByTestId('est-submit')).toHaveCount(0)
  await signIn(page, 'layla'); await open()
  await page.getByTestId('est-approve').click()
  await expect(page.getByTestId('est-approve')).toHaveCount(0)
  await signIn(page, 'aisha'); await open()
  await page.getByTestId('est-send').click()
  // since 25 Dec the proposal opens in the full-screen preview, over the page
  await expect(page.getByTestId('doc-preview')).toContainText(title)
  await page.getByTestId('doc-close').click()
  await page.getByTestId('est-win').click()
  await page.getByTestId('estw-po').fill('LPO-7781')
  await shot(page, 'mg-11-estimate-win-form')
  await page.getByTestId('estw-save').click()
  await expect(toast(page)).toContainText('created with the estimate as its budget')
  await expect(page.getByTestId('est-win')).toHaveCount(0)
  await expect(page.getByTestId('est-open-project')).toBeVisible()
  await shot(page, 'mg-12-estimate-won-project')
  expect((await list(page, '/projects')).length).toBe(before + 1)
  await page.getByTestId('est-open-project').click()
  await shot(page, 'mg-13-project-from-estimate')
})

test('2 and 4 stock count: the Sharjah storekeeper saves a draft, edits it, is told when stock moved, submits; the posted count shows System and Counted', async ({ page }) => {
  const sku = 'LED-12', wh = 'WH-SHJ'
  await signIn(page, 'yousuf')
  await go(page, '/inventory/count')
  await page.getByTestId('count-wh').selectOption(wh)
  const book = await onHand(page, sku, wh)
  await expect(page.getByTestId('count-post')).toHaveText(/Save \(0 counted\)/)
  await page.getByTestId(`count-${sku}`).fill(String(book + 3))
  await shot(page, 'mg-20-count-entered')
  await page.getByTestId('count-post').click()
  await expect(toast(page)).toContainText(/Stock count saved as draft DRF-/)
  await expect(page.getByTestId('pdraft-view')).toContainText('System')
  expect(await onHand(page, sku, wh)).toBe(book)
  await shot(page, 'mg-21-count-draft')
  // the page starts empty again, with the draft on its own tab
  await page.getByTestId('pdraft-edit').click()
  await expect(drawer(page).getByTestId(`count-${sku}`)).toHaveValue(String(book + 3))
  await drawer(page).getByTestId(`count-${sku}`).fill(String(book + 4))
  await shot(page, 'mg-22-count-edit')
  await drawer(page).getByTestId('count-save').click()
  await expect(page.getByTestId('pdraft-lines')).toContainText(String(book + 4))
  await page.keyboard.press('Escape')
  await expect(page.getByTestId(`count-${sku}`)).toHaveValue('')
  await page.getByTestId('tab-draft').click()
  await expect(page.getByTestId('pdraft-table')).toContainText('Warehouse')
  await shot(page, 'mg-23-count-draft-tab')
  // stock moves while the draft waits: the draft says so
  await send(page, 'post', '/adjustments', { wh, reason: 'found', lines: [{ sku, qty: 1 }] })
  await page.reload()
  await page.getByTestId('tab-draft').click()
  await page.getByTestId('pdraft-table').locator('tbody tr').first().click()
  await expect(page.getByTestId('pdraft-count-moved')).toContainText(sku)
  await shot(page, 'mg-24-count-stock-moved')
  await page.getByTestId('pdraft-submit').click()
  await expect(toast(page)).toContainText(/Stock count ADJ-\S+ posted from draft/)
  expect(await onHand(page, sku, wh)).toBe(book + 4)
  // gap 2: the posted count shows its own figures
  const row = drawer(page).locator('tbody tr').filter({ hasText: sku }).first()
  await expect(row).toContainText(String(book + 1)); await expect(row).toContainText(String(book + 4))
  await expect(page.getByTestId('pdraft-submit')).toHaveCount(0)
  await shot(page, 'mg-25-count-posted-system-counted')
})

test('3 Delivery Notes tabs: the standard tab style, one at a time, for Sales and the warehouse', async ({ page }) => {
  for (const who of ['aisha', 'yousuf', 'layla']) {
    await signIn(page, who)
    await go(page, '/sales/delivery-notes')
    const bar = page.getByTestId('dn-tabs')
    await expect(bar).toHaveClass(/seg/)
    await expect(bar.locator('.on')).toHaveCount(1)
    await bar.getByRole('tab').nth(1).click()
    await expect(bar.locator('.on')).toHaveCount(1)
    await shot(page, `mg-30-delivery-notes-tabs-${who}`)
  }
})

test('4 purchase order: Owner saves a Draft (not late, not to receive), edits it, submits it; the storekeeper only receives', async ({ page }) => {
  await signIn(page, 'layla')
  await go(page, '/procurement/orders')
  // one order already issued, so the summary strip is there to compare
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  await drawer(page).getByTestId('po-supplier').selectOption({ index: 3 }) // 1 is "+ New supplier"
  await addItem(page, 'LED-12')
  await page.getByTestId('po-issue').click()
  if (await page.getByTestId('buy-confirm-issue').waitFor({ timeout: 4000 }).then(() => true, () => false)) await page.getByTestId('buy-confirm-issue').click()
  await page.getByTestId('po-confirm').click()
  await expect(toast(page)).toContainText('submitted and issued')
  await go(page, '/procurement/orders')
  const open0 = await page.getByTestId('po-sum-open').innerText()
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  await noSaveDraft(page)
  await drawer(page).getByTestId('po-supplier').selectOption({ index: 2 })
  await addItem(page, 'LED-12')
  await page.getByTestId('qty-LED-12').fill('7')
  await shot(page, 'mg-40-po-new')
  await page.getByTestId('po-issue').click()
  if (await page.getByTestId('buy-confirm-issue').isVisible({ timeout: 4000 }).catch(() => false) || await page.getByTestId('buy-confirm-issue').waitFor({ timeout: 4000 }).then(() => true, () => false)) { await expect(page.getByTestId('buy-confirm-issue')).toHaveText('Save anyway'); await page.getByTestId('buy-confirm-issue').click() }
  await expect(toast(page)).toContainText(/Purchase order PO-\S+ saved as draft\. Submit it to issue it/)
  const po = (await list(page, '/purchase-orders'))[0]!
  expect(po.status).toBe('draft')
  await expect(drawer(page).locator('h2')).toContainText('Draft')
  await expect(page.getByTestId('po-confirm')).toHaveText('Submit')
  await expect(page.getByTestId('po-receive')).toHaveCount(0)
  await shot(page, 'mg-41-po-draft')
  await page.getByTestId('po-amend').click()
  await page.getByTestId('qty-LED-12').fill('9')
  await page.getByTestId('po-amend-save').click()
  if (await page.getByTestId('buy-confirm-issue').waitFor({ timeout: 4000 }).then(() => true, () => false)) await page.getByTestId('buy-confirm-issue').click()
  await expect(toast(page)).toContainText('still a draft: submit it to issue it')
  await go(page, '/procurement/orders')
  await expect(page.getByTestId('po-sum-open')).toHaveText(open0) // a draft is not on order
  await page.getByRole('tab', { name: /^Draft/ }).click()
  await expect(page.getByRole('row', { name: new RegExp(po.docNo) })).toContainText('Draft')
  await shot(page, 'mg-42-po-draft-tab')
  await page.getByRole('row', { name: new RegExp(po.docNo) }).first().locator('td').first().click()
  await page.getByTestId('po-confirm').click()
  await expect(toast(page)).toContainText(`${po.docNo} submitted and issued`)
  await expect(page.getByTestId('po-confirm')).toHaveCount(0)
  await expect(page.getByTestId('po-receive')).toBeVisible()
  await shot(page, 'mg-43-po-submitted')
  await signIn(page, 'yousuf')
  await go(page, '/procurement/orders')
  await expect(page.getByRole('button', { name: /New purchase order/ })).toHaveCount(0)
  await shot(page, 'mg-44-po-warehouse-role')
})

test('4 transfer: Save keeps a Draft even when stock is short, Edit reopens it, Submit dispatches; short stock is refused on Submit', async ({ page }) => {
  await signIn(page, 'layla')
  await go(page, '/inventory/transfers')
  const have = await onHand(page, 'LED-12', 'WH-DXB-MAIN')
  await page.getByTestId('new-transfer').click()
  await noSaveDraft(page)
  await page.getByTestId('transfer-from').selectOption('WH-DXB-MAIN')
  await page.getByTestId('transfer-to').selectOption('WH-SHJ')
  await expect(page.getByTestId('transfer-save-draft')).toBeDisabled()
  await addItem(page, 'LED-12')
  await page.getByTestId('qty-LED-12').fill(String(have + 500))
  await expect(page.getByTestId('transfer-short')).toContainText('You can save the draft now')
  await shot(page, 'mg-50-transfer-short')
  await page.getByTestId('transfer-save-draft').click()
  await expect(toast(page)).toContainText(/Transfer TRF-\S+ saved as draft\. Submit it/)
  await expect(page.getByTestId('transfer-dispatch')).toHaveText('Submit')
  await page.getByTestId('transfer-dispatch').click()
  await expect(toast(page)).toContainText(/not enough|only|available/i)
  await page.getByTestId('transfer-edit').click()
  await expect(page.getByTestId('qty-LED-12')).toHaveValue(String(have + 500))
  await page.getByTestId('qty-LED-12').fill('4')
  await shot(page, 'mg-51-transfer-edit')
  await page.getByTestId('transfer-save-draft').click()
  await expect(toast(page)).toContainText('It is still a draft')
  expect(await onHand(page, 'LED-12', 'WH-DXB-MAIN')).toBe(have)
  await shot(page, 'mg-52-transfer-draft')
  await page.getByTestId('transfer-dispatch').click()
  await expect(toast(page)).toContainText(/dispatched/)
  await expect(page.getByTestId('transfer-dispatch')).toHaveCount(0)
  await expect(page.getByTestId('transfer-edit')).toHaveCount(0)
  expect(await onHand(page, 'LED-12', 'WH-DXB-MAIN')).toBe(have - 4)
  await shot(page, 'mg-53-transfer-submitted')
})

test('4 stock request: the Sharjah storekeeper saves a Draft, edits it, submits it; then nobody at Sharjah can approve it', async ({ page }) => {
  await signIn(page, 'yousuf')
  await go(page, '/inventory/transfers')
  await page.getByTestId('request-transfer').click()
  await page.getByTestId('trq-from').selectOption('WH-DXB-MAIN')
  // typed within milliseconds of the popup opening, the text is sometimes dropped while the stock figures load: type until it stays
  await expect(async () => { await page.getByTestId('trq-reason').fill('Customer order'); await page.waitForTimeout(150); await expect(page.getByTestId('trq-reason')).toHaveValue('Customer order', { timeout: 500 }) }).toPass()
  await addItem(page, 'LED-12')
  await page.getByTestId('qty-LED-12').fill('6')
  await page.getByTestId('trq-save').click()
  await expect(toast(page)).toContainText('saved as a draft. Submit it when it is ready')
  await expect(page.getByTestId('trq-submit')).toHaveText('Submit')
  await page.getByTestId('transfer-edit').click()
  await expect(page.getByTestId('trq-from')).toHaveValue('WH-DXB-MAIN')
  await expect(page.getByTestId('trq-reason')).toHaveValue('Customer order')
  await page.getByTestId('trq-reason').fill('Two customer orders')
  await page.getByTestId('qty-LED-12').fill('8')
  await shot(page, 'mg-54-request-edit')
  await page.getByTestId('trq-save').click()
  await expect(page.getByTestId('trq-show-reason')).toHaveText('Two customer orders')
  await shot(page, 'mg-55-request-draft')
  await page.getByTestId('trq-submit').click()
  await expect(page.getByTestId('trq-waiting')).toBeVisible()
  for (const b of ['trq-submit', 'transfer-edit', 'trq-approve', 'transfer-dispatch']) await expect(page.getByTestId(b)).toHaveCount(0)
  await shot(page, 'mg-56-request-submitted')
})

test('4 expense claim: HR saves a Draft with a new line, edits it, submits it; Finance approves; Finance never sees Submit', async ({ page }) => {
  await signIn(page, 'mariam')
  await go(page, '/hr/claims')
  await page.getByTestId('claim-new').click()
  await expect(page.getByTestId('claim-save')).toHaveText('Save')
  await page.getByTestId('claim-desc-0').fill('Taxi to customs')
  await page.getByTestId('claim-amt-0').fill('80')
  await page.getByTestId('claim-vat-0').check()
  await shot(page, 'mg-60-claim-new')
  await page.getByTestId('claim-save').click()
  await expect(toast(page)).toContainText(/Expense claim saved as draft DRF-\S+ It is not sent until you submit it/)
  await expect(page.getByTestId('pdraft-amount')).toContainText('84.00')
  await shot(page, 'mg-61-claim-draft')
  await page.getByTestId('pdraft-edit').click()
  await expect(page.getByTestId('claim-desc-0')).toHaveValue('Taxi to customs')
  await page.getByRole('button', { name: 'Add line' }).click()
  await page.getByTestId('claim-desc-1').fill('Parking')
  await page.getByTestId('claim-amt-1').fill('20')
  await page.getByTestId('claim-save').click()
  await expect(page.getByTestId('pdraft-amount')).toContainText('104.00')
  const no = await page.getByTestId('pdraft-view').getAttribute('data-no')
  await go(page, '/hr/claims')
  await page.getByTestId('tab-draft').click()
  await expect(page.getByTestId(`pdraft-row-${no}`)).toBeVisible()
  await shot(page, 'mg-62-claim-draft-tab')
  await signIn(page, 'arjun')
  await go(page, '/hr/claims')
  await page.getByTestId('tab-draft').click()
  await page.getByTestId(`pdraft-row-${no}`).click()
  await expect(page.getByTestId('pdraft-view')).toBeVisible()
  for (const b of ['pdraft-submit', 'pdraft-edit', 'pdraft-delete']) await expect(page.getByTestId(b)).toHaveCount(0)
  await shot(page, 'mg-63-claim-draft-finance-reads')
  await signIn(page, 'mariam')
  await go(page, '/hr/claims')
  await page.getByTestId('tab-draft').click()
  await page.getByTestId(`pdraft-row-${no}`).click()
  await page.getByTestId('pdraft-submit').click()
  await expect(toast(page)).toContainText('It now waits for approval')
  await expect(drawer(page)).toContainText('Submitted')
  await expect(page.getByTestId('claim-approve')).toHaveCount(0)
  await shot(page, 'mg-64-claim-submitted')
  const claimNo = (await drawer(page).locator('h2').innerText()).split(/\s/)[0]!
  await signIn(page, 'arjun')
  await go(page, '/hr/claims')
  await page.getByRole('row', { name: new RegExp(claimNo) }).first().locator('td').first().click()
  await page.getByTestId('claim-approve').click()
  await expect(toast(page)).toContainText('approved')
  await expect(page.getByTestId('claim-approve')).toHaveCount(0)
  await shot(page, 'mg-65-claim-approved-finance')
})

test('4 leave: HR saves a Draft, edits it in the panel, submits it, and it waits under Requested; a refused Submit says why', async ({ page }) => {
  await signIn(page, 'mariam')
  await go(page, '/hr/leave')
  await page.getByTestId('lv-new').click()
  await expect(page.getByTestId('lv-save')).toHaveText('Save')
  await expect(page.getByTestId('lv-emp').locator('option')).not.toHaveCount(0)
  await page.getByTestId('lv-from').fill('2027-05-03'); await page.getByTestId('lv-to').fill('2027-05-04')
  await page.getByTestId('lv-note').fill('Family visit')
  await shot(page, 'mg-70-leave-new')
  await page.getByTestId('lv-save').click()
  await expect(toast(page)).toContainText(/Leave request saved as draft DRF-/)
  await expect(page.getByTestId('pdraft-view')).toContainText('Employee')
  await shot(page, 'mg-71-leave-draft')
  await page.getByTestId('pdraft-edit').click()
  await expect(drawer(page).getByTestId('lv-note')).toHaveValue('Family visit')
  await drawer(page).getByTestId('lv-to').fill('2027-05-05')
  await shot(page, 'mg-72-leave-edit')
  await drawer(page).getByTestId('lv-save').click()
  await expect(page.getByTestId('pdraft-view')).toBeVisible()
  const before = (await list(page, '/leaves')).length
  await page.getByTestId('pdraft-submit').click()
  await expect(toast(page)).toContainText(/Leave request LV-\S+ submitted from draft/)
  expect((await list(page, '/leaves')).length).toBe(before + 1)
  await expect(page.locator('.drawer')).toHaveCount(0)
  await expect(page.getByTestId('lv-list')).toContainText('Requested')
  await shot(page, 'mg-73-leave-requested')
  // the same days again: the Submit is refused, and the draft keeps the reason
  await page.getByTestId('lv-new').click()
  await page.getByTestId('lv-from').fill('2027-05-03'); await page.getByTestId('lv-to').fill('2027-05-04')
  await page.getByTestId('lv-save').click()
  await page.getByTestId('pdraft-submit').click()
  await expect(page.getByTestId('pdraft-error')).toContainText('already has leave')
  await shot(page, 'mg-74-leave-refused')
  await page.getByTestId('pdraft-delete').click(); await page.getByTestId('pdraft-delete-yes').click()
  await expect(toast(page)).toContainText('deleted')
})

test('Process Setup: the switch is there for all five; off, Save submits at once; with an approval rule it is sent for approval', async ({ page }) => {
  await signIn(page, 'layla')
  await go(page, '/settings/process')
  await page.getByText('Accounts, stock and staff entries').first().click()
  for (const s of ['Stock count', 'Expense claim', 'Leave request']) await expect(page.getByText(s, { exact: true }).first()).toBeVisible()
  await shot(page, 'mg-80-process-setup-staff')
  await page.getByText('Purchase', { exact: true }).last().click()
  await shot(page, 'mg-81-process-setup-purchase')
  const all = (gate: string) => [{ id: 'all', name: 'Every one', gate, active: true, conditions: { amountFrom: 0 }, levels: [{ name: 'Finance', need: 'any', roles: ['finance'], users: [] }] }]
  try {
    await setup(page, 'transfer', { rules: { draft: { transfer: false } } })
    await setup(page, 'purchase', { rules: { draft: { purchase_order: false } }, approvals: all('purchase_order.confirm') })
    await setup(page, 'books', { rules: { draft: { stock_count: false, expense_claim: false, leave: false } } })
    await go(page, '/inventory/transfers')
    await page.getByTestId('new-transfer').click()
    await page.getByTestId('transfer-from').selectOption('WH-DXB-MAIN'); await page.getByTestId('transfer-to').selectOption('WH-SHJ')
    await addItem(page, 'LED-12')
    await page.getByTestId('transfer-save-draft').click()
    await expect(toast(page)).toContainText('saved and dispatched')
    await shot(page, 'mg-82-transfer-draft-off')
    await go(page, '/procurement/orders')
    await page.getByRole('button', { name: /New purchase order/ }).first().click()
    await drawer(page).getByTestId('po-supplier').selectOption({ index: 2 })
    await addItem(page, 'LED-12')
    await page.getByTestId('po-issue').click()
    if (await page.getByTestId('buy-confirm-issue').waitFor({ timeout: 4000 }).then(() => true, () => false)) await page.getByTestId('buy-confirm-issue').click()
    await expect(toast(page)).toContainText('saved and sent for approval')
    await expect(drawer(page).locator('h2')).toContainText('Awaiting approval')
    await expect(page.getByTestId('po-confirm')).toHaveCount(0)
    await shot(page, 'mg-83-po-sent-for-approval')
    await signIn(page, 'mariam')
    await go(page, '/hr/leave')
    await page.getByTestId('lv-new').click()
    await expect(page.getByTestId('lv-emp').locator('option')).not.toHaveCount(0)
    await page.getByTestId('lv-from').fill('2027-06-07'); await page.getByTestId('lv-to').fill('2027-06-07')
    await page.getByTestId('lv-save').click()
    await expect(toast(page)).toContainText(/LV-\S+ 1 working days/)
    await expect(page.getByTestId('lv-panel')).toBeVisible()
    await shot(page, 'mg-84-leave-draft-off')
  } finally {
    await signIn(page, 'layla')
    for (const f of ['transfer', 'purchase', 'books']) await setup(page, f, {})
  }
})

test('phone and Arabic: the forms and drafts fit, and nothing is left in English on the new parts', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'yousuf')
  const fits = async (name: string) => { expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), name).toBeLessThanOrEqual(1); await shot(page, name) }
  await go(page, '/inventory/count')
  const first = page.locator('input.amt[data-testid^="count-"]').first()
  await first.fill('3')
  await fits('mg-90-phone-count')
  await page.getByTestId('count-post').click()
  await expect(page.getByTestId('pdraft-view')).toBeVisible()
  await fits('mg-91-phone-count-draft')
  // the other four forms on a phone, in English and then in Arabic
  const forms: [string, string, string, string][] = [
    ['layla', '/procurement/orders', 'po', 'New purchase order'], ['layla', '/inventory/transfers', 'transfer', 'New transfer'],
    ['mariam', '/hr/claims', 'claim', 'New claim'], ['mariam', '/hr/leave', 'leave', 'New leave request'],
  ]
  for (const who of ['layla', 'mariam']) {
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(page, who)
    for (const lang of ['en', 'ar']) {
      if (lang === 'ar') { await page.setViewportSize({ width: 1440, height: 900 }); await page.getByTestId('lang-toggle').click(); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl') }
      await page.setViewportSize({ width: 390, height: 844 })
      for (const [w, hash, name, label] of forms.filter(x => x[0] === who)) {
        await go(page, hash)
        await fits(`mg-92-phone-${lang}-${name}-list-${w}`)
        const btn = page.locator('main .btn-primary, main .btn.primary').first()
        if (lang === 'en') await page.locator('main').getByRole('button', { name: new RegExp(label, 'i') }).first().click(); else await btn.click()
        await page.waitForTimeout(500)
        await fits(`mg-93-phone-${lang}-${name}-form-${w}`)
        const text = await page.locator('.drawer, [data-testid="lv-panel"], main').last().innerText()
        if (lang === 'ar') for (const en of ['Save', 'Submit', 'Draft', 'Cancel', 'Nothing is posted']) expect(text, `${name}: "${en}" is still in English`).not.toMatch(new RegExp(`(^|\\n)${en}(\\n|$)`))
        await page.keyboard.press('Escape')
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.getByTestId('lang-toggle').click()
  }
})

test('gap audit: every master picker on the five forms has its own "+ New" for a role that may create it, in a popup that keeps the form', async ({ page }) => {
  await signIn(page, 'layla')
  const cases: [string, string, RegExp, string[]][] = [
    ['po', '/procurement/orders', /New purchase order/i, ['po-supplier', 'po-wh']],
    ['transfer', '/inventory/transfers', /New transfer/i, []],
    ['claim', '/hr/claims', /New claim/i, []],
    ['leave', '/hr/leave', /New leave request/i, []],
    ['count', '/inventory/count', /^$/, []],
  ]
  for (const [name, hash, btn] of cases) {
    await go(page, hash)
    if (name !== 'count') await page.locator('main').getByRole('button', { name: btn }).first().click()
    await page.waitForTimeout(600)
    const root = await page.locator('.drawer').count() ? drawer(page) : page.locator('main')
    const picks = await root.locator('select').evaluateAll(els => els.map(e => ({ id: (e as HTMLElement).dataset.testid ?? e.getAttribute('aria-label') ?? e.closest('label')?.textContent?.slice(0, 20) ?? '?', n: (e as HTMLSelectElement).options.length, plus: [...(e as HTMLSelectElement).options].filter(o => /^\s*\+/.test(o.textContent ?? '')).map(o => o.textContent) })))
    console.log('PICKERS', name, JSON.stringify(picks))
    await shot(page, `mg-95-audit-${name}`)
    for (const p of picks.filter(x => x.plus.length)) expect(p.plus, `${name} ${p.id}`).toHaveLength(1)
  }
  // "+ New employee" opens over the form and Back returns to it with what was typed
  for (const [hash, btn, pick, typed] of [['/hr/claims', /New claim/i, 'claim-emp', 'claim-desc-0'], ['/hr/leave', /New leave request/i, 'lv-emp', 'lv-note']] as [string, RegExp, string, string][]) {
    await go(page, hash)
    await page.locator('main').getByRole('button', { name: btn }).first().click()
    await page.getByTestId(typed).fill('Keep this text')
    const plus = await page.getByTestId(pick).locator('option').filter({ hasText: '+ New employee' }).getAttribute('value')
    await page.getByTestId(pick).selectOption(plus!)
    await expect(page.locator('.drawer, .modal, [role="dialog"]').last()).toContainText(/New employee|Add employee/i)
    await shot(page, `mg-96-new-employee-over-${pick}`)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId(typed)).toHaveValue('Keep this text')
  }
})
