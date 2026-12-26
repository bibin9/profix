import { execFileSync } from 'node:child_process'
import { forgetBranches } from './branch-memory'
import { test, expect, type Page } from '@playwright/test'

/* 24 Dec: New purchase bill puts Items (no PO), goods bought without an order, ahead of Expense (no PO), and starts on it
   when no order is waiting to be billed. Matching a purchase order stays first for those who have purchase orders.
   As a person works: no test-only submit or landing. */
test.use({ storageState: { cookies: [], origins: [] } })
const PW = 'Profix-e2e-2026'
const CLERK_PW = 'Teal-lantern-harbour-58'
const SHOTS = process.env.SHOTS_DIR
const RUN = String(Date.now()).slice(-6)
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
type R = Record<string, any>
const signIn = async (page: Page, who: string, pw = PW) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(pw)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const api = async (page: Page, method: 'get' | 'post' | 'put', path: string, data?: object): Promise<any> => { const r = await page.request[method]('/api' + path, data ? { data } : {}); expect(r.status(), `${path} ${await r.text()}`).toBe(200); return r.json() }
const dr = (page: Page) => page.locator('.drawer').last()
const tabs = (page: Page) => dr(page).getByRole('tablist').first().getByRole('tab')
const chosen = (page: Page) => dr(page).getByRole('tablist').first().locator('[role=tab].on')
const newBill = async (page: Page) => { await page.goto('/#/finance/bills'); await page.reload(); await page.getByTestId('bill-new').click(); await expect(page.getByTestId('bill-ref')).toBeVisible() }
const onHand = async (page: Page, sku: string, wh: string) => Number(((await api(page, 'get', '/stock')) as R[]).find(s => s.sku === sku && s.wh === wh)?.onHand ?? 0)
const ALL = ['Match a purchase order', 'Items (no PO)', 'Expense (no PO)']
const NORTH = 'Northgate Switchgear Trading LLC'

/** Save, open the draft from the Draft tab, Submit; gives the posted bill. */
const saveAndSubmit = async (page: Page, ref: string, name: string) => {
  await page.getByTestId('bill-save').click(); await expect(page.getByTestId('bill-save')).toHaveCount(0)
  const d = ((await api(page, 'get', '/posting-drafts?type=bill')).drafts as R[]).find(x => x.summary.includes(ref))!
  expect((await api(page, 'get', '/purchase-bills') as R[]).some(b => b.supplierInvoiceNo === ref)).toBe(false)
  return { d, submit: async () => {
    await expect(page.getByTestId('pdraft-submit')).toBeVisible(); await shot(page, `${name}-draft`)
    await page.getByTestId('pdraft-submit').click(); await expect(page.getByTestId('pdraft-submit')).toHaveCount(0)
    const b = (await api(page, 'get', '/purchase-bills') as R[]).find(x => x.supplierInvoiceNo === ref)!
    expect(b).toBeTruthy(); return b
  } }
}
const openDraft = async (page: Page, no: string) => {
  await page.goto('/#/finance/bills'); await page.reload(); await page.getByTestId('user-menu').waitFor()
  const row = page.getByTestId(`pdraft-row-${no}`)
  if (!(await row.isVisible().catch(() => false))) await page.getByRole('tab', { name: /^Draft/ }).click()
  await row.click()
}

test.beforeEach(() => forgetBranches())

for (const who of ['layla', 'arjun']) test(`${who}: the item purchase tab comes before the expense tab; with receipts waiting the order tab still opens`, async ({ page }) => {
  await signIn(page, 'layla')
  const free = { name: `Market Trader ${who} ${RUN}`, id: '' }
  free.id = (await api(page, 'post', '/suppliers', { name: free.name, phone: '+971 6 555 0102', city: 'Dubai' })).id
  await signIn(page, who); await newBill(page)
  await expect(tabs(page)).toHaveText(ALL)
  const waiting = await page.getByTestId('bill-po').count() > 0
  await expect(chosen(page)).toHaveText(waiting ? 'Match a purchase order' : 'Items (no PO)')
  await shot(page, `01-${who}-tabs`)
  // a supplier with nothing waiting: straight to the items
  await page.goto('/#/masters/suppliers'); await page.reload()
  await page.getByRole('row', { name: free.name }).first().click()
  await page.getByTestId('start-bill').click()
  await expect(page.getByTestId('bill-ref')).toBeVisible()
  await expect(chosen(page)).toHaveText('Items (no PO)')
  await expect(page.getByTestId('bill-items-supplier')).toHaveValue(free.id)
  await shot(page, `02-${who}-from-supplier-opens-on-items`)
})

test('a bill clerk without the Purchase Orders screen (as in the photo): opens on Items, first of two tabs', async ({ page }) => {
  await signIn(page, 'layla')
  await api(page, 'put', '/roles/bill_clerk', { name: 'Bill clerk', perms: { 'finance:bills': ['view', 'create', 'post'], 'inventory:items': ['view'], 'crm:suppliers': ['view'] } })
  await api(page, 'post', '/users', { name: 'Bill Clerk', email: `clerk${RUN}@marwacoast.example`, password: CLERK_PW, roleId: 'bill_clerk', branches: 'all' })
  const admin = process.env.TEST_ADMIN_URL ?? 'postgres://profix:profix@localhost:5432/postgres'
  execFileSync('psql', [`${admin.replace(/\/[^/]*$/, '')}/${process.env.DB ?? 'profix_e2e'}`, '-q', '-c', `UPDATE app_user SET must_change_pw=false WHERE email='clerk${RUN}@marwacoast.example'`])
  await signIn(page, `clerk${RUN}`, CLERK_PW); await newBill(page)
  await expect(tabs(page)).toHaveText(['Items (no PO)', 'Expense (no PO)'])
  await expect(chosen(page)).toHaveText('Items (no PO)')
  await expect(page.getByTestId('bill-items')).toBeVisible()
  await shot(page, '03-clerk-opens-on-items')
})

test('finance buys goods without an order for Sharjah: what is typed stays across tabs, Save keeps a draft, Submit posts, stock and the supplier balance go up, then it is paid', async ({ page }) => {
  await signIn(page, 'arjun')
  await newBill(page)
  await dr(page).getByTestId('bill-mode-items').click()
  const ref = `ITM-${RUN}`
  await page.getByTestId('bill-ref').fill(ref)
  await page.getByTestId('bill-items-supplier').selectOption({ label: NORTH })
  const wh = 'WH-SHJ', before = await onHand(page, 'LED-12', wh)
  await page.getByTestId('bill-wh').selectOption(wh)
  await page.getByTestId('line-add-item').selectOption('LED-12')
  await page.getByTestId('qty-LED-12').fill('7')
  await tabs(page).filter({ hasText: 'Expense' }).click(); await shot(page, '04-expense-tab-second')
  await expect(page.getByTestId('bill-ref')).toHaveValue(ref); await expect(page.getByTestId('bill-supplier').locator('option:checked')).toHaveText(NORTH)
  await dr(page).getByTestId('bill-mode-items').click()
  await expect(page.getByTestId('qty-LED-12')).toHaveValue('7'); await expect(page.getByTestId('bill-wh')).toHaveValue(wh)
  await shot(page, '05-items-filled')
  const s = await saveAndSubmit(page, ref, '06-items')
  expect(await onHand(page, 'LED-12', wh)).toBe(before) // a draft moves nothing
  await openDraft(page, s.d.draftNo)
  // Edit opens the draft on the tab it was saved on
  await page.getByTestId('pdraft-edit').click(); await expect(chosen(page)).toHaveText('Items (no PO)'); await expect(page.getByTestId('qty-LED-12')).toHaveValue('7')
  await page.getByTestId('bill-save').click(); await expect(page.getByTestId('bill-save')).toHaveCount(0)
  await openDraft(page, s.d.draftNo)
  const b = await s.submit()
  expect(await onHand(page, 'LED-12', wh)).toBe(before + 7)
  expect(Number(b.outstanding)).toBe(Number(b.total))
  await page.goto('/#/finance/bills'); await page.reload(); await page.getByRole('row', { name: b.docNo }).first().click()
  await expect(page.getByTestId('bill-lines')).toContainText('LED-12'); await expect(page.getByTestId('bill-pay')).toBeVisible(); await shot(page, '07-items-posted')
  await api(page, 'post', '/supplier-payments', { supplierId: b.supplierId, amount: b.total, bankAccount: '1110', date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date()), allocations: [{ billId: b.id, amount: b.total }] })
  await page.reload(); await page.goto('/#/finance/bills'); await page.getByRole('tab', { name: /^All/ }).first().click(); await page.getByRole('row', { name: b.docNo }).first().click()
  await expect(page.getByTestId('bill-lines')).toBeVisible(); await expect(page.getByTestId('bill-pay')).toHaveCount(0); await shot(page, '08-items-paid')
  expect(Number((await api(page, 'get', '/purchase-bills') as R[]).find(x => x.id === b.id)!.outstanding)).toBe(0)
})

test('an expense bill still works from its tab; its draft opens again on Expense', async ({ page }) => {
  await signIn(page, 'layla'); await newBill(page)
  await tabs(page).filter({ hasText: 'Expense' }).click()
  const ref = `EXP-${RUN}`
  await page.getByTestId('bill-ref').fill(ref); await page.getByTestId('bill-supplier').selectOption({ label: NORTH }); await page.getByTestId('bill-net').fill('120.50')
  await shot(page, '09-expense-filled')
  const s = await saveAndSubmit(page, ref, '10-expense')
  await openDraft(page, s.d.draftNo); await page.getByTestId('pdraft-edit').click()
  await expect(chosen(page)).toHaveText('Expense (no PO)'); await expect(page.getByTestId('bill-net')).toHaveValue('120.50')
  await page.getByTestId('bill-save').click(); await expect(page.getByTestId('bill-save')).toHaveCount(0)
  await openDraft(page, s.d.draftNo)
  expect(Number((await s.submit()).subtotal)).toBe(120.5)
})

test('+ New supplier on the items tab opens over the bill, is picked after saving, and nothing typed is lost', async ({ page }) => {
  await signIn(page, 'layla'); await newBill(page); await dr(page).getByTestId('bill-mode-items').click()
  await page.getByTestId('bill-ref').fill(`NS-${RUN}`)
  await page.getByTestId('line-add-item').selectOption('LED-12')
  await page.getByTestId('bill-items-supplier').selectOption('__new__')
  const pop = page.locator('.drawer-quick').last(); await expect(pop).toBeVisible(); await shot(page, '11-new-supplier-popup')
  await pop.getByLabel(/^Company name/).first().fill(`Popup Supplier ${RUN}`); await pop.getByLabel(/^Phone/).first().fill('501234567')
  await pop.getByTestId('party-trn').fill(`1005000${RUN}00003`.slice(0, 15).padEnd(15, '3')); await pop.getByTestId('party-licence-expiry').fill('2099-06-30')
  await pop.getByLabel(/^Address line 1/).first().fill('Warehouse 6, Al Quoz 3')
  await pop.getByRole('button', { name: /^Save/ }).click(); await page.waitForTimeout(800); await shot(page, '11b-supplier-picked')
  await expect(page.locator('.drawer-quick')).toHaveCount(0)
  await expect(page.getByTestId('bill-items-supplier').locator('option:checked')).toContainText(`Popup Supplier ${RUN}`, { ignoreCase: true })
  await expect(page.getByTestId('bill-ref')).toHaveValue(`NS-${RUN}`); await expect(page.getByTestId('qty-LED-12')).toBeVisible()
})

test('the storekeeper and sales have no new bill button', async ({ page }) => {
  for (const who of ['yousuf', 'aisha']) {
    await signIn(page, who); await page.goto('/#/finance/bills'); await page.waitForTimeout(800)
    await expect(page.getByTestId('bill-new')).toHaveCount(0); await shot(page, `12-${who}-no-new-bill`)
  }
})

test('phone (390): the same order of tabs', async ({ page }) => {
  await signIn(page, 'arjun'); await page.setViewportSize({ width: 390, height: 844 }); await newBill(page)
  await expect(tabs(page)).toHaveText(ALL); await dr(page).getByTestId('bill-mode-items').click(); await shot(page, '13-phone')
})
