import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { addItem } from './add-item'

/* BR-109 (20 Dec): stock transfer request and approval between branches, end to end on the screens, as each role and branch.
   Abu Dhabi (a storekeeper limited to Abu Dhabi) asks Sharjah for 100; Sharjah (Yousuf, Sharjah only) sees it on Home, in
   Approvals and under "Awaiting my approval", approves 80 with a reason, dispatches with the vehicle and driver and can print
   the dispatch note; Abu Dhabi receives 78 and reports 2 damaged, which stay in transit; Sharjah takes them back. Then:
   a rejection with a reason, Finance writing off short goods, and a transfer Sharjah sent unasked that Abu Dhabi refuses.
   Each button shows only to the branch whose step it is. Desktop and phone. Screenshots to SHOTS_DIR. */
const PW = 'Profix-e2e-2026'
const AUH_EMAIL = 'hamad.trq@marwacoast.example', AUH_PW = 'Copper-meadow-2041'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const ready = async (page: Page) => expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(who.includes('@') ? who : `${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(who === AUH_EMAIL ? AUH_PW : PW)
  await page.getByTestId('login-submit').click()
  await ready(page)
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const drawer = (page: Page) => page.locator('.drawer').last()
const call = async (page: Page, path: string, data: object = {}) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const toast = (page: Page) => page.locator('.toast').last()
const openTransfer = async (page: Page, docNo: string) => {
  await page.goto('/#/inventory/transfers'); await page.reload(); await ready(page)
  const f = page.getByPlaceholder(/Filter this list|Search|Filter Transfers/).first()
  if (await f.isVisible().catch(() => false)) await f.fill(docNo)
  await page.getByRole('row', { name: new RegExp(docNo) }).first().locator('td').first().click()
  await expect(drawer(page)).toContainText(docNo)
}
const SKU = 'MCB-32'
let req: Row

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())

test('setup (owner): a storekeeper for Abu Dhabi only, and stock at Sharjah to ask for', async ({ page }) => {
  await signIn(page, 'layla')
  const u = await page.request.post('/api/users', { data: { email: AUH_EMAIL, name: 'Hamad Saeed', roleId: 'warehouse', branches: ['BR-AUH'], password: 'Temp-pass-2026' } })
  if (u.status() === 200) {
    await page.context().clearCookies()
    expect((await page.request.post('/api/auth/login', { data: { email: AUH_EMAIL, password: 'Temp-pass-2026' } })).status()).toBe(200)
    expect((await page.request.post('/api/auth/change-password', { data: { current: 'Temp-pass-2026', next: AUH_PW } })).status()).toBe(200)
    await signIn(page, 'layla')
  }
  await call(page, '/adjustments', { wh: 'WH-SHJ', reason: 'found', lines: [{ sku: SKU, qty: 300, unitCost: 4 }] })
})

test('Abu Dhabi asks Sharjah for 100 from the Transfers list: Save makes a draft, Submit sends it', async ({ page }) => {
  await signIn(page, AUH_EMAIL)
  await page.goto('/#/inventory/transfers'); await ready(page)
  await page.getByTestId('request-transfer').click()
  const d = drawer(page)
  await expect(d).toContainText('Request stock from another branch')
  // the source list holds other branches' warehouses although this user sees only Abu Dhabi
  await d.getByTestId('trq-from').selectOption('WH-SHJ')
  await d.getByTestId('trq-to').selectOption('WH-AUH-MUS')
  await addItem(page, SKU)
  await page.getByTestId(`qty-${SKU}`).fill('100')
  await expect(d.getByTestId(`trq-avail-${SKU}`)).toContainText(/available/)
  // Save waits for the reason
  await expect(d.getByTestId('trq-save')).toBeDisabled()
  // typed within milliseconds of the popup opening, the text is sometimes dropped while the stock figures load: type until it stays
  await expect(async () => { await d.getByTestId('trq-reason').fill('Site order for Mussafah'); await page.waitForTimeout(150); await expect(d.getByTestId('trq-reason')).toHaveValue('Site order for Mussafah', { timeout: 500 }) }).toPass()
  await shot(page, 'trq-01-request-form-abu-dhabi')
  await d.getByTestId('trq-save').click()
  await expect(toast(page)).toContainText(/saved as a draft/)
  const v = drawer(page)
  await expect(v).toContainText(/Draft/i)
  await expect(v.getByTestId('transfer-dispatch')).toHaveCount(0)
  await expect(v.getByTestId('trq-submit')).toBeVisible()
  await shot(page, 'trq-02-request-draft-send-button')
  await v.getByTestId('trq-submit').click()
  await expect(toast(page)).toContainText(/sent to Sharjah/)
  await expect(drawer(page)).toContainText(/Requested/i)
  await expect(drawer(page).getByTestId('trq-submit')).toHaveCount(0)
  await expect(drawer(page).getByTestId('trq-approve')).toHaveCount(0)
  await expect(drawer(page).getByTestId('trq-withdraw')).toBeVisible()
  await expect(drawer(page).getByTestId('trq-show-reason')).toHaveText('Site order for Mussafah')
  await shot(page, 'trq-03-requested-abu-dhabi-view')
  const list = (await (await page.request.get('/api/transfers')).json()) as Row[]
  req = list.find(x => x.status === 'requested' && x.toWh === 'WH-AUH-MUS')!
  expect(req).toBeTruthy()
})

test('Sharjah sees it on Home and in Approvals, approves 80 of 100 with a reason, and dispatches with the vehicle and driver', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/home'); await ready(page)
  await expect(page.getByTestId('home-trq-waiting')).toContainText(req.docNo)
  await shot(page, 'trq-04-home-waiting-sharjah')
  await page.goto('/#/reports/approvals'); await page.reload(); await ready(page)
  await expect(page.getByTestId(`pa-row-${req.docNo}`)).toContainText('100 × ' + SKU) // My Tasks: in the one list, 22 Dec
  await shot(page, 'trq-05-approvals-waiting-sharjah')
  await page.getByTestId(`pa-review-${req.docNo}`).click()
  const d = drawer(page)
  await expect(d).toContainText(req.docNo)
  // only the sending branch's steps: Approve and Reject; no Receive, no Withdraw
  await expect(d.getByTestId('trq-approve')).toBeVisible()
  await expect(d.getByTestId('trq-reject')).toBeVisible()
  await expect(d.getByTestId('transfer-receive')).toHaveCount(0)
  await expect(d.getByTestId('trq-withdraw')).toHaveCount(0)
  await d.getByTestId('trq-approve').click()
  const pop = page.getByTestId('trq-approve-popup')
  await expect(pop.getByTestId(`trq-src-${SKU}`)).not.toHaveText('…')
  await pop.getByTestId(`trq-qty-${SKU}`).fill('80')
  await expect(pop.getByTestId('trq-approve-save')).toBeDisabled()
  await expect(pop.getByTestId('trq-approve-why')).toContainText('Say why')
  await pop.getByTestId(`trq-why-${SKU}`).fill('Keeping 20 for a Sharjah order')
  await shot(page, 'trq-06-approve-popup-part')
  await pop.getByTestId('trq-approve-save').click()
  await expect(toast(page)).toContainText(/part approved/)
  const v = drawer(page)
  await expect(v).toContainText(/Part approved/i)
  await expect(v.getByTestId(`cut-why-${SKU}`)).toContainText('Keeping 20 for a Sharjah order')
  await expect(v.getByTestId('trq-approve')).toHaveCount(0)
  await v.getByTestId('trq-dispatch').click()
  const dp = page.getByTestId('trq-dispatch-popup')
  await dp.getByTestId('trq-vehicle').fill('Truck SHJ 4471')
  await dp.getByTestId('trq-driver').fill('Imran Khan')
  await shot(page, 'trq-07-dispatch-popup-vehicle-driver')
  await dp.getByTestId('trq-dispatch-save').click()
  await expect(toast(page)).toContainText(/dispatched/)
  const w = drawer(page)
  await expect(w).toContainText(/In Transit/i)
  await expect(w.getByTestId('trq-show-vehicle')).toHaveText('Truck SHJ 4471')
  await expect(w.getByTestId('trq-dispatch')).toHaveCount(0)
  await expect(w.getByTestId('transfer-receive')).toHaveCount(0)
  await w.getByTestId('trq-print').click()
  await expect(page.getByTestId('print-frame').last()).toHaveAttribute('data-doc', 'transfer-note')
  const html = await page.getByTestId('print-frame').last().evaluate(f => (f as HTMLIFrameElement).contentDocument?.body.innerText ?? '')
  expect(html).toContain('Truck SHJ 4471'); expect(html).toContain('Imran Khan'); expect(html).toContain('80')
  await shot(page, 'trq-08-dispatched-sharjah')
})

test('Abu Dhabi receives 78 and reports 2 damaged with a reason: they stay in transit', async ({ page }) => {
  await signIn(page, AUH_EMAIL)
  await openTransfer(page, req.docNo)
  const d = drawer(page)
  await expect(d.getByTestId('transfer-receive')).toBeVisible()
  await expect(d.getByTestId('trq-dispatch')).toHaveCount(0)
  await d.getByTestId(`short-qty-${SKU}`).fill('2')
  await expect(d.getByTestId(`receive-${SKU}`)).toHaveValue('78')
  await expect(d.getByTestId('transfer-receive')).toBeDisabled()
  await d.getByTestId(`short-why-${SKU}`).fill('Cracked casing')
  await shot(page, 'trq-09-receive-78-two-damaged')
  await d.getByTestId('transfer-receive').click()
  await expect(toast(page)).toContainText(/stays in transit/)
  const v = drawer(page)
  await expect(v).toContainText(/Partially Received/i)
  await expect(v.getByTestId(`short-${SKU}`)).toContainText('Cracked casing')
  await expect(v.getByTestId(`transit-${SKU}`)).toHaveText('2')
  // the receiver cannot take them back or write them off
  await expect(v.getByTestId('trq-return')).toHaveCount(0)
  await expect(v.getByTestId('trq-writeoff')).toHaveCount(0)
  await shot(page, 'trq-10-partly-received-short-shown')
})

test('Sharjah takes the 2 damaged back: transit clears and the transfer is closed', async ({ page }) => {
  await signIn(page, 'yousuf')
  await openTransfer(page, req.docNo)
  const d = drawer(page)
  await expect(d.getByTestId('trq-writeoff')).toHaveCount(0)
  await d.getByTestId('trq-return').click()
  const pop = page.getByTestId('trq-reason-popup')
  await expect(pop.getByTestId('trq-settle-qty')).toContainText('2')
  await expect(pop.getByTestId('trq-reason-save')).toBeDisabled()
  await pop.getByTestId('trq-reason-text').fill('Back for repair')
  await shot(page, 'trq-11-take-back-popup')
  await pop.getByTestId('trq-reason-save').click()
  await expect(toast(page)).toContainText(/back in Sharjah/)
  const v = drawer(page)
  await expect(v).toContainText(/Received/i)
  await expect(v.getByTestId(`transit-${SKU}`)).toHaveText('0')
  await expect(v.getByTestId('trq-return')).toHaveCount(0)
  await shot(page, 'trq-12-closed-after-take-back')
})

test('Finance writes off short goods; Sharjah rejects a request with a reason and Abu Dhabi sees why', async ({ page }) => {
  // a second request, short on arrival, through the API
  await signIn(page, AUH_EMAIL)
  const r0 = await call(page, '/transfers/request', { fromWh: 'WH-SHJ', toWh: 'WH-AUH-MUS', reason: 'Showroom stock', lines: [{ sku: SKU, qty: 6 }] })
  const r = await call(page, `/transfers/${r0.id}/submit-request`)
  const n0 = await call(page, '/transfers/request', { fromWh: 'WH-SHJ', toWh: 'WH-AUH-MUS', reason: 'Display unit', lines: [{ sku: SKU, qty: 3 }] })
  const n = await call(page, `/transfers/${n0.id}/submit-request`)
  await signIn(page, 'yousuf')
  await call(page, `/transfers/${r.id}/approve`)
  await call(page, `/transfers/${r.id}/dispatch`, { vehicle: 'Van 12' })
  // the rejection, on the screen
  await openTransfer(page, n.docNo)
  await drawer(page).getByTestId('trq-reject').click()
  const pop = page.getByTestId('trq-reason-popup')
  await pop.getByTestId('trq-reason-text').fill('Stock is booked for a Sharjah project')
  await shot(page, 'trq-13-reject-popup')
  await pop.getByTestId('trq-reason-save').click()
  await expect(toast(page)).toContainText(/rejected/)
  await expect(drawer(page)).toContainText(/Rejected/i)
  await signIn(page, AUH_EMAIL)
  await call(page, `/transfers/${r.id}/receive`, { lines: [{ lineNo: 1, qty: 5, short: 1, shortReason: 'Missing from the van' }] })
  await openTransfer(page, n.docNo)
  await expect(drawer(page).getByTestId('trq-show-reject')).toHaveText('Stock is booked for a Sharjah project')
  await expect(drawer(page).getByTestId('trq-approve')).toHaveCount(0)
  await shot(page, 'trq-14-rejected-abu-dhabi-sees-why')
  // Finance (all branches) writes off the missing unit
  await signIn(page, 'arjun')
  await openTransfer(page, r.docNo)
  const d = drawer(page)
  await expect(d.getByTestId('trq-writeoff')).toBeVisible()
  await expect(d.getByTestId('trq-approve')).toHaveCount(0)
  // the item before: the piece still counts in what the company holds (26 Dec: it went on counting after the write-off)
  const get = async (path: string) => (await (await page.request.get('/api' + path)).json())
  const check = async () => ((await get('/home/data-checks')).checks as Row[]).find(c => c.id === 'stock')!
  const adjusted = async () => ((await get('/stock-cost-adjustments')) as Row[]).filter(a => a.sku === SKU && a.sourceType === 'transfer_write_off').reduce((s, a) => s + Number(a.qty), 0)
  expect((await check()).ok, JSON.stringify(await check())).toBe(true); expect(await adjusted()).toBe(0)
  await d.getByTestId('trq-writeoff').click()
  await page.getByTestId('trq-reason-text').fill('Lost in transit, driver statement on file')
  await shot(page, 'trq-15-finance-write-off-popup')
  // the same popup and the transfer behind it on a phone: nothing wider than the screen, the button in reach
  const desk = page.viewportSize()!
  await page.setViewportSize({ width: 360, height: 740 })
  await expect(page.getByTestId('trq-reason-save')).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  await shot(page, 'trq-15-finance-write-off-popup-phone')
  await page.setViewportSize(desk)
  await page.getByTestId('trq-reason-save').click()
  await expect(toast(page)).toContainText(/written off/)
  await expect(drawer(page)).toContainText(/Received/i)
  await shot(page, 'trq-16-written-off-closed')
  await page.setViewportSize({ width: 360, height: 740 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  // the number and the two stores have the width of the phone, not a column between the buttons
  const head = await drawer(page).locator('.drawer-head').evaluate(h => { const t = h.querySelector<HTMLElement>('.drawer-titles')!, n = t.querySelector('h2')!; return { width: t.offsetWidth, tall: h.offsetHeight, cut: n.scrollWidth - n.clientWidth } })
  expect(head.width).toBeGreaterThan(320); expect(head.tall).toBeLessThan(130); expect(head.cut).toBeLessThanOrEqual(1)
  await shot(page, 'trq-16-written-off-closed-phone')
  await page.setViewportSize(desk)
  // the piece left the item's quantity and value, the stock check still agrees with the ledger, and the button is gone
  await expect(drawer(page).getByTestId('chain-transit')).not.toContainText('on the way'); await expect(drawer(page).getByTestId('chain-received')).toContainText('5 of 6 units')
  expect(await adjusted()).toBe(-1); expect((await check()).ok, JSON.stringify(await check())).toBe(true)
  await expect(drawer(page).getByTestId('trq-writeoff')).toHaveCount(0)
  for (const who of ['arjun', 'layla', 'yousuf']) {
    await signIn(page, who)
    await page.goto('/#/inventory/items'); await ready(page)
    await page.getByRole('textbox', { name: 'Filter Items' }).fill(SKU)
    await page.getByRole('button', { name: `Open ${SKU}`, exact: true }).first().click()
    await expect(drawer(page).getByTestId('item-stock-table')).toBeVisible()
    await shot(page, `trq-17-item-after-write-off-${who}`)
  }
})

test('Q5: Sharjah sends stock unasked; Abu Dhabi refuses it and it goes back', async ({ page }) => {
  await signIn(page, 'yousuf')
  const t = await call(page, '/transfers', { fromWh: 'WH-SHJ', toWh: 'WH-AUH-MUS', dispatch: true, lines: [{ sku: SKU, qty: 7 }] })
  await openTransfer(page, t.docNo)
  await expect(drawer(page).getByTestId('trq-refuse')).toHaveCount(0)
  await signIn(page, AUH_EMAIL)
  await openTransfer(page, t.docNo)
  const d = drawer(page)
  await expect(d.getByTestId('transfer-receive')).toBeVisible()
  await expect(d.getByTestId('trq-refuse')).toBeVisible()
  await shot(page, 'trq-17-pushed-transfer-receive-or-refuse')
  await d.getByTestId('trq-refuse').click()
  await page.getByTestId('trq-reason-text').fill('We did not order these')
  await page.getByTestId('trq-reason-save').click()
  await expect(toast(page)).toContainText(/refused/)
  await expect(drawer(page)).toContainText(/Rejected/i)
  await expect(drawer(page).getByTestId('transfer-receive')).toHaveCount(0)
  await shot(page, 'trq-18-refused-back-to-sharjah')
})

test('list tabs: Requested, Awaiting my approval, Approved and Rejected; roles without stock rights see no Request button', async ({ page }) => {
  await signIn(page, AUH_EMAIL)
  const r0 = await call(page, '/transfers/request', { fromWh: 'WH-SHJ', toWh: 'WH-AUH-MUS', reason: 'Weekend sale', lines: [{ sku: SKU, qty: 4 }] })
  const r = await call(page, `/transfers/${r0.id}/submit-request`)
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/transfers'); await ready(page)
  await page.getByRole('tab', { name: /Awaiting my approval/ }).click()
  await expect(page.getByRole('row', { name: new RegExp(r.docNo) })).toBeVisible()
  await shot(page, 'trq-19-list-awaiting-my-approval')
  await page.getByRole('tab', { name: /Rejected/ }).click()
  await expect(page.getByRole('row', { name: /TRF/ }).first()).toBeVisible()
  // sales (stock view only) has no Request stock button
  await signIn(page, 'aisha')
  await page.goto('/#/inventory/transfers'); await ready(page)
  await expect(page.getByTestId('request-transfer')).toHaveCount(0)
  await expect(page.getByTestId('new-transfer')).toHaveCount(0)
})

test('phone: Abu Dhabi sees its request, Sharjah approves in the popup', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, AUH_EMAIL)
  const r0 = await call(page, '/transfers/request', { fromWh: 'WH-SHJ', toWh: 'WH-AUH-MUS', neededBy: '2099-01-01', reason: 'Phone check', lines: [{ sku: SKU, qty: 9 }] })
  const r = await call(page, `/transfers/${r0.id}/submit-request`)
  await openTransfer(page, r.docNo)
  await expect(drawer(page)).toContainText(/Requested/i)
  await shot(page, 'trq-20-phone-requested')
  await signIn(page, 'yousuf')
  await openTransfer(page, r.docNo)
  await drawer(page).getByTestId('trq-approve').click()
  await expect(page.getByTestId('trq-approve-popup')).toBeVisible()
  await shot(page, 'trq-21-phone-approve-popup')
  await page.getByTestId('trq-approve-save').click()
  await expect(toast(page)).toContainText(/approved/)
  await expect(drawer(page).getByTestId('trq-dispatch')).toBeVisible()
  await shot(page, 'trq-22-phone-approved-dispatch-next')
})
