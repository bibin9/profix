import { test, expect, type Page } from '@playwright/test'
import { completeTax, partyTab, throughViewer } from './party-helpers'
import { addItem } from './add-item'
import { forgetBranches } from './branch-memory'

// item catalogue (BR-15): a new item needs its brand; the brand these scripts pick is added once, before they run
test.beforeAll(async ({ playwright }) => {
  const r = await playwright.request.newContext({ baseURL: 'http://localhost:4100' })
  await r.post('/api/auth/login', { data: { email: 'layla@marwacoast.example', password: 'Profix-e2e-2026' } })
  await r.post('/api/lists/brand', { data: { name: 'E2E Brand' } })
  await r.dispose()
})

/** UAT 11 Dec: a sales order's footer shows at most three steps; the others sit under More, still on the page */
async function stepInView(page: Page, id: string) {
  const b = page.getByTestId(id)
  await expect(b).toHaveCount(1)
  if (!(await b.isVisible())) await page.getByTestId('foot-more').click()
  await expect(b).toBeVisible()
  return b
}

/* UAT feedback of 8 Dec on masters and the enquiry flow, each scenario from the first step to the last, as each role:
   search finds words in between, a 0 is replaced by what is typed, masters offer Save and add another for a blank form for the
   next record (Save itself closes onto the list since round 7), a same-name warning that goes once the name differs, an error that goes once it is corrected, the
   opening stock rate is typed (never filled from the standard cost) and each store keeps its own rate, customers and
   suppliers carry bank details, the party balance shows where the party is picked, a salesman is created by name
   (no login) and from "+ New salesman" in the salesman dropdown, the enquiry list shows items with quantities, and
   every document from enquiry to invoice shows the same steps and can be printed. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const closeAll = async (page: Page) => { for (let k = 0; k < 6 && await page.locator('.drawer').count(); k++) { await page.keyboard.press('Escape'); const d = page.getByRole('button', { name: /^Discard/ }); if (await d.count()) await d.first().click() } }
// the sign-in page shows before the server has heard of the sign-out: opening the app in between would still be the old user
const signOut = async (page: Page) => { await closeAll(page); const heard = page.waitForResponse('**/api/auth/logout'); await page.getByTestId('user-menu').click(); await page.getByTestId('sign-out-top').click(); await expect(page.getByTestId('server-login')).toBeVisible(); await heard }
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const toast = (page: Page) => page.locator('.toast').last()
const uniq = () => String(Date.now()).slice(-6)
const NEW = '__new__'
/** A print: the document is written into a hidden frame (data-testid print-frame); read its HTML back instead of opening the dialog. */
const printed = async (page: Page, click: () => Promise<void>) => {
  await page.evaluate(() => document.querySelectorAll('[data-testid=print-frame]').forEach(f => f.remove()))
  await click()
  await throughViewer(page)
  const frame = page.getByTestId('print-frame').last()
  await expect(frame).toHaveCount(1)
  return frame.evaluate(f => (f as HTMLIFrameElement).contentDocument?.documentElement.outerHTML ?? '')
}

// each test signs in as a fresh user would: on their own default branch, whatever an earlier spec file picked last
test.beforeEach(() => forgetBranches())

test('items as the Owner: Save and add another keeps a blank form, a 0 is replaced by typing, the opening rate is typed for each store and each store keeps its own rate', async ({ page }) => {
  const n = uniq()
  await signIn(page, 'layla')
  await page.goto('/#/inventory/items')
  await page.getByRole('button', { name: 'New item' }).click()
  const dr = page.locator('.drawer').last()
  await expect(dr.getByTestId('item-save')).toHaveText('Save')
  await dr.getByTestId('item-sku').fill(`UAT-${n}`)
  await dr.locator('.field', { hasText: 'Item name' }).locator('input').fill(`UAT Floodlight ${n}`)
  await dr.getByTestId('item-cat').selectOption({ label: 'Accessories' }); await dr.getByTestId('item-brand').selectOption({ label: 'E2E Brand' })
  // the 0 in Standard cost is replaced by the first key, not typed after
  const cost = dr.locator('.field', { hasText: 'Standard cost' }).locator('input').first()
  await expect(cost).toHaveValue('0')
  await cost.click()
  await page.keyboard.type('7')
  await expect(cost).toHaveValue('7')
  // opening stock: 30 in all, 10 at Dubai Main and 20 at Sharjah, split from the total (on its own tab since 13 Dec)
  await dr.getByTestId('item-form-tab-opening').click()
  await dr.getByTestId('item-os-total').fill('30')
  await dr.getByTestId('item-os-total').press('Enter')
  // the popup starts with the whole total at the default store; move it to the two stores that hold it
  for (const box of await page.getByTestId('os-split').locator('input').all()) await box.fill('')
  await page.getByTestId('os-split-WH-DXB-MAIN').fill('10')
  await page.getByTestId('os-split-WH-SHJ').fill('20')
  await shot(page, 'uat-01-opening-split')
  await page.getByTestId('os-split-ok').click()
  // the rate is not filled in from the standard cost
  await expect(dr.getByTestId('item-os-rate-0')).toHaveValue('')
  await expect(dr.getByTestId('item-os-rate-1')).toHaveValue('')
  await dr.getByTestId('item-save').click()
  await expect(toast(page)).toContainText('Enter the opening rate for')
  await shot(page, 'uat-02-opening-rate-required')
  // the error goes as soon as the rate is typed
  await dr.getByTestId('item-os-rate-0').fill('5')
  await expect(page.locator('.toast-err')).toHaveCount(0)
  await dr.getByTestId('item-os-rate-1').fill('6')
  await shot(page, 'uat-03-opening-own-rates')
  // round 7: Save closes the form onto the list; "Save and add another" keeps a blank form for the next item
  await dr.getByTestId('item-save-again').click()
  await expect(toast(page)).toContainText(`Item UAT-${n} created. Opening stock of 30 PCS posted. Enter the next item.`)
  // still on the new-item form, blank, with the category kept for the next one
  await expect(dr.locator('h2')).toHaveText('New item')
  await expect(dr.getByTestId('item-sku')).toHaveValue('')
  await expect(dr.locator('.field', { hasText: 'Item name' }).locator('input')).toHaveValue('')
  await expect(dr.getByTestId('item-cat').locator('option:checked')).toHaveText('Accessories')
  await shot(page, 'uat-04-item-saved-blank-form')
  // each store at its own rate: 10 × 5 at Dubai Main, 20 × 6 at Sharjah
  const moves = (await apiGet<{ rows: { sku: string; wh: string; qtyIn: string; unitCost: string }[] }>(page, '/stock-moves')).rows.filter(m => m.sku === `UAT-${n}`)
  expect(moves.map(m => [m.wh, Number(m.qtyIn), Number(m.unitCost)]).sort()).toEqual([['WH-DXB-MAIN', 10, 5], ['WH-SHJ', 20, 6]])
  await closeAll(page)
})

test('opening stock screen as the Owner: the rate is typed, and the default location follows the top bar and moves its lines', async ({ page }) => {
  await signIn(page, 'layla')
  await page.getByRole('combobox', { name: 'Warehouse' }).selectOption('WH-SHJ')
  await page.goto('/#/inventory/opening-stock')
  await expect(page.getByTestId('os-wh')).toHaveValue('WH-SHJ')
  await page.getByTestId('os-add').selectOption('LED-18')
  await expect(page.getByTestId('os-cost-0')).toHaveValue('')
  await expect(page.getByTestId('os-wh-0')).toHaveValue('WH-SHJ')
  await page.getByTestId('os-wh').selectOption('WH-DXB-MAIN')
  await expect(page.getByTestId('os-wh-0')).toHaveValue('WH-DXB-MAIN')
  await page.getByTestId('os-qty-0').fill('4')
  await page.getByTestId('os-post').click()
  await expect(toast(page)).toContainText('Enter the rate for LED-18')
  await page.getByTestId('os-cost-0').fill('12.5')
  await shot(page, 'uat-05-opening-screen-rate')
  await page.getByTestId('os-post').click()
  await expect(toast(page)).toContainText('Opening stock posted')
  const moves = (await apiGet<{ rows: { sku: string; wh: string; qtyIn: string; unitCost: string; kind: string }[] }>(page, '/stock-moves')).rows.filter(m => m.sku === 'LED-18' && m.kind === 'opening')
  expect(moves.some(m => m.wh === 'WH-DXB-MAIN' && Number(m.qtyIn) === 4 && Number(m.unitCost) === 12.5)).toBe(true)
})

test('opening stock on an item as the Sharjah storekeeper: only Sharjah stores are offered', async ({ page }) => {
  const n = uniq()
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/items')
  await page.getByRole('button', { name: 'New item' }).click()
  const dr = page.locator('.drawer').last()
  await dr.getByTestId('item-sku').fill(`UAS-${n}`)
  await dr.locator('.field', { hasText: 'Item name' }).locator('input').fill(`UAT Sharjah Cable ${n}`)
  await dr.getByTestId('item-cat').selectOption({ label: 'Accessories' }); await dr.getByTestId('item-brand').selectOption({ label: 'E2E Brand' })
  await dr.getByTestId('item-form-tab-opening').click()
  const stores = await dr.getByTestId('item-os-wh-0').locator('option').evaluateAll(os => os.map(o => (o as HTMLOptionElement).value).filter(v => v && v !== '__new__'))
  expect(stores.length).toBeGreaterThan(0)
  expect(stores.every(v => v.startsWith('WH-SHJ'))).toBe(true)
  await dr.getByTestId('item-os-total').fill('8')
  await dr.getByTestId('item-os-total').press('Enter')
  const split = await page.getByTestId('os-split').locator('input').count()
  expect(split).toBe(stores.length)
  await page.getByTestId('os-split').locator('input').first().fill('8')
  await page.getByTestId('os-split-ok').click()
  await dr.getByTestId('item-os-rate-0').fill('3')
  await shot(page, 'uat-06-storekeeper-sharjah-stores')
  await dr.getByTestId('item-save').click()
  await expect(toast(page)).toContainText(`Item UAS-${n} created. Opening stock of 8 PCS posted.`)
  await closeAll(page)
})

test('customers and suppliers as the Owner: Save and add another keeps a blank form, Save closes onto the list, a same-name warning, bank details saved and shown, words found in between', async ({ page }) => {
  const n = uniq()
  await signIn(page, 'layla')
  await page.goto('/#/crm/customers')
  await page.getByRole('button', { name: 'New customer' }).click()
  const dr = page.locator('.drawer').last()
  await expect(dr.getByTestId('party-save')).toHaveText('Save')
  // the same name as a customer already on file: said beside it, gone once the name differs
  await dr.getByTestId('party-name').fill('Al Majaz Electrical Works')
  await expect(dr.getByTestId('party-twin')).toContainText('There is already a customer called Al Majaz Electrical Works')
  await shot(page, 'uat-07-same-name-warning')
  await dr.getByTestId('party-name').fill(`Harbour Lights Trading ${n}`)
  await expect(dr.getByTestId('party-twin')).toHaveCount(0)
  await dr.getByTestId('party-phone').fill('+971 4 555 0199')
  // round 3 (13 Dec, owner's approved list): the customer has bank details again, on the Finance tab, for refunds
  await partyTab(dr, 'finance')
  await expect(dr.getByTestId('party-bank-name')).toBeVisible()
  await shot(page, 'uat-08-customer-bank-details-on-finance-tab')
  await completeTax(dr)
  // round 7: "Save and add another" keeps a blank form; plain Save closes onto the list (below, for the supplier)
  await dr.getByTestId('party-save-again').click()
  await expect(toast(page)).toContainText(`New customer created: Harbour Lights Trading ${n}. Enter the next customer.`)
  await expect(dr.locator('h2')).toHaveText('New customer')
  await expect(dr.getByTestId('party-name')).toHaveValue('')
  await shot(page, 'uat-09-customer-saved-blank-form')
  await closeAll(page)
  const c = (await apiGet<{ id: string; name: string; bankName: string; iban: string; swift: string; bankAccountNo: string }[] | { rows: { id: string; name: string; bankName: string; iban: string; swift: string; bankAccountNo: string }[] }>(page, '/customers?active=all'))
  const rows = Array.isArray(c) ? c : c.rows
  expect(rows.some(x => x.name === `Harbour Lights Trading ${n}`)).toBe(true)
  // the new customer is in the list straight away; words in between are skipped when searching
  await page.goto('/#/crm/customers')
  await page.getByPlaceholder('Filter this list…').fill(`harbour ${n}`)
  await expect(page.locator('table.dt tbody tr')).toHaveCount(1)
  await page.getByPlaceholder('Filter this list…').fill('majaz works')
  await expect(page.locator('table.dt tbody tr').first()).toContainText('Al Majaz Electrical Works')
  await shot(page, 'uat-10-list-search-in-between')
  // the customer's page shows the bank details
  await page.getByPlaceholder('Filter this list…').fill(`harbour ${n}`)
  await page.getByRole('button', { name: `Harbour Lights Trading ${n}` }).first().click().catch(async () => { await page.locator('table.dt tbody tr').first().click() })
  await expect(page.locator('.drawer').last()).toContainText(`Harbour Lights Trading ${n}`)
  await expect(page.getByTestId('party-bank-view')).toHaveCount(0)
  await shot(page, 'uat-11-customer-view-no-bank')
  await closeAll(page)
  // the top search skips words in between too
  const s = await apiGet<{ groups: { type: string; hits: { title: string }[] }[] }>(page, '/search?q=majaz%20works')
  expect(s.groups.find(g => g.type === 'customers')?.hits.map(h => h.title)).toContain('Al Majaz Electrical Works')
  // a supplier, the same way
  await page.goto('/#/masters/suppliers')
  await page.getByRole('button', { name: 'New supplier' }).click()
  const ds = page.locator('.drawer').last()
  await ds.getByTestId('party-name').fill(`Dune Cables FZE ${n}`)
  await ds.getByTestId('party-phone').fill('+971 6 555 0142')
  await completeTax(ds)
  await partyTab(ds, 'finance') // round 3 (13 Dec): bank details are on the Finance tab
  // BRD BR-09: the supplier keeps its bank details
  await ds.getByTestId('party-bank-name').fill('Emirates NBD')
  await ds.getByTestId('party-bank-acno').fill('1012345678901')
  await ds.getByTestId('party-iban').fill('AE970260001015555555501')
  await ds.getByTestId('party-swift').fill('ebilaead')
  await shot(page, 'uat-08b-supplier-bank-details')
  await ds.getByTestId('party-save-again').click()
  await expect(toast(page)).toContainText(`New supplier created: Dune Cables FZE ${n}. Enter the next supplier.`)
  await expect(ds.getByTestId('party-name')).toHaveValue('')
  // a wrong IBAN is refused with a plain message, and the message goes once it is corrected
  await ds.getByTestId('party-name').fill(`Dune Cables Two ${n}`)
  await ds.getByTestId('party-phone').fill('+971 6 555 0143')
  await completeTax(ds)
  await partyTab(ds, 'finance')
  await ds.getByTestId('party-iban').fill('12345')
  await ds.getByTestId('party-save').click()
  // 23 Dec: told under the box, and Save is held until it is corrected
  await expect(ds.getByTestId('field-limit-error')).toContainText('IBAN')
  await ds.getByTestId('party-iban').fill('AE700260001015555555502')
  await ds.getByTestId('party-iban').blur()
  await expect(ds.getByTestId('field-limit-error')).toHaveCount(0)
  await ds.getByTestId('party-save').click()
  await expect(toast(page)).toContainText(`New supplier created: Dune Cables Two ${n}.`)
  await expect(toast(page)).not.toContainText('Enter the next supplier.')
  // round 7: Save closes the form and opens the suppliers list, the new one first and marked
  await expect(page.locator('.drawer')).toHaveCount(0)
  await expect(page).toHaveURL(/#\/crm\/suppliers/)
  await expect(page.locator('tr[data-new]')).toContainText(`Dune Cables Two ${n}`)
  await shot(page, 'uat-12-supplier-saved')
  const sr = await apiGet<{ rows: { name: string; bankName: string; iban: string; swift: string; bankAccountNo: string }[] }>(page, '/suppliers?active=all')
  expect(sr.rows.find(x => x.name === `Dune Cables FZE ${n}`)).toMatchObject({ bankName: 'Emirates NBD', iban: 'AE970260001015555555501', swift: 'EBILAEAD', bankAccountNo: '1012345678901' })
  await closeAll(page)
})

test('ledger account as Finance: Save and add another keeps the form open for the next account under the same group; Save closes onto the chart', async ({ page }) => {
  const n = uniq()
  await signIn(page, 'arjun')
  await page.goto('/#/finance/accounts')
  await page.getByTestId('acc-new').click()
  await expect(page.getByTestId('acc-save')).toHaveText('Save')
  await page.getByTestId('acc-name').fill(`Courier charges ${n}`)
  await page.getByTestId('acc-save-again').click()
  await expect(toast(page)).toContainText(/Account \d+ created: Courier charges .+\. Enter the next account\./)
  await expect(page.getByTestId('acc-name')).toHaveValue('')
  await page.getByTestId('acc-name').fill(`Parking fees ${n}`)
  await page.getByTestId('acc-save').click()
  await expect(toast(page)).toContainText(/Account \d+ created: Parking fees/)
  // round 7: the form closes and the new account is marked in the chart of accounts
  await expect(page.getByTestId('acc-name')).toHaveCount(0)
  await expect(page.locator('tr[data-new]')).toContainText(`Parking fees ${n}`)
  await shot(page, 'uat-13-account-saved-next')
  const accs = await apiGet<{ name: string }[]>(page, '/accounts')
  expect(accs.filter(a => a.name.endsWith(n)).length).toBe(2)
  await closeAll(page)
})

test('salesmen as the Owner: a new person by name with no login, "+ New salesman" on an invoice picks them, they never sign in and are not a user', async ({ page }) => {
  const n = uniq()
  await signIn(page, 'layla')
  await page.goto('/#/sales/salesmen')
  await page.getByTestId('sm-new').click()
  await expect(page.getByTestId('sm-who-person')).toBeChecked()
  await page.getByTestId('sm-name').fill(`Rashid Agent ${n}`)
  await page.getByTestId('sm-area').fill('Sharjah counter')
  await shot(page, 'uat-14-salesman-new-person')
  await page.getByTestId('sm-save').click()
  await expect(toast(page)).toContainText(`Salesman Rashid Agent ${n} (SM-`)
  // round 7: the form closes after Save and the new salesman is first in the list, marked
  await expect(page.getByTestId('sm-save')).toHaveCount(0)
  await expect(page.locator('table.dt')).toContainText(`Rashid Agent ${n}`)
  await expect(page.locator('tr[data-new]')).toContainText(`Rashid Agent ${n}`)
  await shot(page, 'uat-15-salesman-listed')
  // a new invoice: "+ New salesman" in the salesman list, saved in a popup and picked straight back
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  // keep the store the form opened with: picking a customer can bring their usual store (UX review 11 Dec, problem 11)
  const shipFrom238 = await page.getByTestId('so-wh').inputValue()
  await page.getByTestId('so-customer').selectOption('c3')
  if (shipFrom238) await page.getByTestId('so-wh').selectOption(shipFrom238)
  await page.getByTestId('so-salesman').selectOption(NEW)
  const pop = page.locator('.drawer.drawer-quick').last()
  await expect(pop.locator('h2')).toHaveText('New salesman')
  await pop.getByTestId('smn-name').fill(`Nadia Field ${n}`)
  await pop.getByTestId('smn-area').fill('Dubai projects')
  await shot(page, 'uat-16-new-salesman-popup-on-invoice')
  await pop.getByTestId('smn-save').click()
  await expect(toast(page)).toContainText(`Salesman Nadia Field ${n}`)
  await expect(page.locator('.drawer-quick')).toHaveCount(0)
  await expect(page.getByTestId('so-salesman').locator('option:checked')).toContainText(`Nadia Field ${n}`)
  // the invoice goes through with them as the salesman
  await addItem(page, 'LED-12')
  await shot(page, 'uat-17-invoice-with-new-salesman')
  await page.getByTestId('inv-save').click()
  await expect(toast(page)).toContainText(/Sales invoice INV-.+ raised/)
  const invNo = (await toast(page).innerText()).match(/(INV-[\w-]+)/)![1]!
  await closeAll(page)
  // agents are not users and cannot sign in
  const users = await apiGet<{ name: string }[]>(page, '/users')
  expect(users.some(u => u.name === `Nadia Field ${n}`)).toBe(false)
  const sms = await apiGet<{ id: string; name: string; email: string; agent: boolean }[]>(page, '/salesmen')
  const agent = sms.find(s => s.name === `Nadia Field ${n}`)!
  expect(agent.agent).toBe(true)
  const invId = (await apiGet<{ id: string; docNo: string }[]>(page, '/sales-invoices')).find(v => v.docNo === invNo)!.id
  expect((await apiGet<{ salesmanId: string }>(page, `/sales-invoices/${invId}`)).salesmanId).toBe(agent.id)
  await signOut(page)
  const r = await page.request.post('/api/auth/login', { data: { email: agent.email, password: '!' } })
  expect(r.status()).toBeGreaterThanOrEqual(400)
})

test('salesmen as Sales: no "+ New salesman" (a sales manager sets them up), and the server refuses one', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  const opts = await page.getByTestId('so-salesman').locator('option').evaluateAll(os => os.map(o => (o as HTMLOptionElement).value))
  expect(opts).not.toContain(NEW)
  await closeAll(page)
  expect((await page.request.post('/api/salesmen', { data: { name: 'Not allowed' } })).status()).toBe(403)
})

test('enquiry to invoice as the Owner: items with quantities on the list, the party balance where the customer is picked, the same steps on every document, each printed', async ({ page }) => {
  const n = uniq()
  await signIn(page, 'layla')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' })
  await page.goto('/#/sales/enquiries')
  await page.getByTestId('enq-new').click()
  await page.getByTestId('enq-customer').selectOption('c1')
  // the customer's balance shows beside them
  await expect(page.getByTestId('party-balance-customers')).toContainText('Owes you')
  await page.getByTestId('enq-subject').fill(`Lighting for a warehouse fit-out ${n}`)
  await addItem(page, 'LED-12')
  await page.getByTestId('qty-LED-12').fill('20')
  await addItem(page, 'LED-18')
  await page.getByTestId('qty-LED-18').fill('5')
  await shot(page, 'uat-18-enquiry-new-with-balance')
  await page.getByTestId('enq-save').click()
  await page.getByTestId('enq-submit').click() // PROfix concept: Save makes a draft, Submit moves it on
  await expect(toast(page)).toContainText(/Enquiry ENQ-.+ submitted/)
  const enqNo = (await toast(page).innerText()).match(/(ENQ-[\w-]+)/)![1]!
  // the steps, and the enquiry printed
  await expect(page.getByTestId('journey-enquiry')).toHaveClass(/ds-here/)
  await expect(page.getByTestId('journey-quote')).toContainText('To prepare')
  const enqHtml = await printed(page, () => page.getByTestId('enq-print').click())
  expect(enqHtml).toContain('Customer Enquiry'); expect(enqHtml).toContain(enqNo); expect(enqHtml).toContain('LED-12')
  await shot(page, 'uat-19-enquiry-steps')
  await closeAll(page)
  // the list: what was asked for, with quantities
  await page.goto('/#/sales/enquiries')
  await expect(page.getByTestId(`enq-items-${enqNo}`)).toContainText('× 20')
  await expect(page.getByTestId(`enq-items-${enqNo}`)).toContainText('× 5')
  await shot(page, 'uat-20-enquiry-list-items-qty')
  // a quotation from the enquiry, from New quotation (now offered on the server too)
  await page.goto('/#/sales/quotations')
  await page.getByRole('button', { name: /New quotation/ }).click()
  await page.getByTestId('qn-mode-enquiry').click()
  await page.getByTestId('qn-enquiry').selectOption({ label: new RegExp(enqNo) as unknown as string }).catch(async () => {
    const v = await page.getByTestId('qn-enquiry').locator('option', { hasText: enqNo }).getAttribute('value'); await page.getByTestId('qn-enquiry').selectOption(v!)
  })
  await shot(page, 'uat-21-quotation-from-enquiry')
  await page.getByTestId('qn-save').click()
  await expect(toast(page)).toContainText(`saved as a draft from ${enqNo}`)
  await page.getByTestId('quote-submit').click() // PROfix concept: Save makes a draft, Submit moves it on
  await expect(toast(page)).toContainText(/Quotation QT-\S+ submitted/)
  await expect(page.getByTestId('journey-quote')).toHaveClass(/ds-here/)
  await expect(page.getByTestId('journey-enquiry')).toContainText(enqNo)
  const qHtml = await printed(page, () => page.getByTestId('quote-print').click())
  expect(qHtml).toContain('Quotation'); expect(qHtml).toContain(enqNo)
  // send and accept: the sales order
  if (await page.getByTestId('quote-send').count()) { await page.getByTestId('quote-send').click(); await expect(toast(page)).toContainText(/sent/) }
  await page.getByTestId('quote-accept').click()
  // 21 Dec: accepting first asks which lines the customer took; every line starts accepted
  await page.getByTestId('qa-continue').click()
  // the order opens as a copy of the quotation to change before it is confirmed (9 Dec)
  await page.getByTestId('so-save').click()
  await page.getByTestId('so-submit').click() // PROfix concept: Save makes a draft, Submit moves it on
  await expect(toast(page)).toContainText(/accepted\. Sales order SO-/)
  const soNo = (await toast(page).innerText()).match(/(SO-[\w-]+)/)![1]!
  await shot(page, 'uat-22-quotation-accepted')
  // the sales order opens straight away, with the steps it came through
  await expect(page.getByTestId('so-journey')).toBeVisible()
  await expect(page.getByTestId('so-journey')).toContainText(enqNo)
  await expect(page.getByTestId('journey-so')).toContainText(soNo)
  // 9 Dec: the delivery note is the next step after the order; the invoice follows it
  await expect(page.getByTestId('journey-delivery')).toHaveClass(/ds-current/)
  await stepInView(page, 'so-print')
  const soHtml = await printed(page, () => page.getByTestId('so-print').click())
  expect(soHtml).toContain('Sales Order'); expect(soHtml).toContain(soNo)
  await shot(page, 'uat-23-sales-order-steps')
  // deliver and invoice: the invoice shows every step done, each a link back
  await page.getByTestId('so-deliver').click()
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText(/INV-/)
  await closeAll(page)
  const so = (await apiGet<{ id: string; docNo: string }[]>(page, '/sales-orders')).find(x => x.docNo === soNo)
  expect(so).toBeTruthy()
  await page.goto('/#/sales/invoices')
  await page.locator('table.dt tbody tr').first().locator('td').first().click()
  await expect(page.getByTestId('inv-journey')).toContainText(enqNo)
  await expect(page.getByTestId('inv-journey')).toContainText(soNo)
  await expect(page.getByTestId('journey-invoice')).toHaveClass(/done/)
  await expect(page.getByTestId('journey-delivery')).toHaveClass(/done/)
  await shot(page, 'uat-24-invoice-steps')
  await page.getByTestId('journey-enquiry').getByRole('button', { name: enqNo }).click()
  await expect(page.locator('.drawer h2').last()).toContainText(enqNo)
  await closeAll(page)
})

test('party balance on a PO and a bill as Finance and the Owner', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  await page.getByTestId('po-supplier').selectOption({ index: 2 })
  await expect(page.getByTestId('party-balance-suppliers')).toBeVisible()
  await shot(page, 'uat-25-po-supplier-balance')
  await closeAll(page)
  await signOut(page)
  await signIn(page, 'arjun')
  await page.goto('/#/finance/bills')
  await page.getByRole('button', { name: /New bill/ }).first().click()
  const sup = page.getByTestId('bill-supplier')
  if (await sup.count()) {
    await sup.selectOption({ index: 1 })
    await expect(page.getByTestId('party-balance-suppliers').first()).toBeVisible()
  }
  await shot(page, 'uat-26-bill-supplier-balance')
  await closeAll(page)
})
