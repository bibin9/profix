import { test, expect, type Locator, type Page } from '@playwright/test'

/* Type-to-search in every dropdown (server build). Each role runs a whole document from the first step to the last,
   picking every customer, supplier, warehouse, item, account and employee by typing part of its name. The "+ New …"
   entries stay in the list whatever is typed, Escape closes only the list, and the change reaches the form and the
   server exactly as a pick from the browser's own list did. Runs last, so the other specs see the data they expect. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const okToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const pop = (page: Page) => page.getByTestId('select-search')
const searchBox = (page: Page) => page.getByTestId('select-search-input')

/** Open the dropdown (click, or tap on a phone), type, and pick the row: the way a person now picks from any list. */
async function pick(page: Page, sel: Locator, typed: string, row: string | RegExp, o: { tap?: boolean; shotName?: string } = {}) {
  if (o.tap) await sel.tap(); else await sel.click()
  await expect(pop(page)).toBeVisible()
  await searchBox(page).fill(typed)
  const hit = pop(page).getByRole('option', { name: row }).first()
  await expect(hit).toBeVisible()
  if (o.shotName) await shot(page, o.shotName)
  if (o.tap) await hit.tap(); else await hit.click()
  await expect(pop(page)).toHaveCount(0)
}
const chosen = (sel: Locator) => sel.locator('option:checked')

test('owner: a purchase order picked by search (supplier, warehouse, item); "+ New supplier" offered (20 Dec); no match says so; the branch filter searches too', async ({ page }) => {
  await signIn(page, 'layla')
  // the top-bar branch list
  await pick(page, page.getByTestId('branch-select'), 'shar', 'Sharjah')
  await expect(chosen(page.getByTestId('branch-select'))).toHaveText('Sharjah')
  await pick(page, page.getByTestId('branch-select'), 'all', /All branches/)
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  const dr = page.locator('.drawer').last()
  const supplier = dr.getByRole('combobox').first()
  // every option is still in the list before typing, and the action row stays at the bottom whatever is typed
  const all = await supplier.locator('option').count()
  await supplier.click()
  await expect(pop(page).getByRole('option')).toHaveCount(all)
  // 20 Dec: the Owner may create suppliers, so the list has its "+ New supplier" row again
  await expect(pop(page).getByRole('option', { name: /\+ New supplier/ })).toHaveCount(1)
  await searchBox(page).fill('zzqq')
  await expect(page.getByTestId('select-search-none')).toContainText('No match for')
  await shot(page, '700-search-no-match-new-stays')
  await page.keyboard.press('Escape')
  await expect(pop(page)).toHaveCount(0)
  await expect(dr).toBeVisible() // Escape closed the list, not the purchase order
  await pick(page, supplier, 'coral', 'Coralline Cable Industries FZE', { shotName: '701-search-supplier-owner' })
  await expect(chosen(supplier)).toHaveText('Coralline Cable Industries FZE')
  const wh = dr.getByRole('combobox').nth(1)
  await pick(page, wh, 'sharjah', /Sharjah Branch Warehouse/, { shotName: '702-search-warehouse-grouped' })
  await expect(wh).toHaveValue('WH-SHJ')
  await pick(page, dr.getByTestId('line-add-item'), 'led-12', /^LED-12 ·/, { shotName: '703-search-item' })
  await expect(dr.getByTestId('qty-LED-12')).toBeVisible()
  await dr.locator('input[type=number]').first().fill('6')
  await dr.getByRole('button', { name: 'Issue purchase order', exact: true }).click()
  // Dubai Main holds LED-12, so the order asks first (open-PO and stock-elsewhere warning); the buyer goes ahead
  await page.getByTestId('buy-confirm-issue').click()
  await okToast(page, /Purchase order PO-\d{4}-\d{5} issued/)
  const po = (await apiGet<{ docNo: string; supplierName?: string; wh?: string; status: string }[]>(page, '/purchase-orders'))[0]!
  expect(po.status).toBe('open')
  await shot(page, '704-search-po-issued')
})

test('owner: the supplier search on an order keeps "+ New supplier" (20 Dec); with no match, Enter opens it with the typed name', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  const supplier = page.locator('.drawer').first().getByRole('combobox').first()
  await supplier.click()
  await searchBox(page).fill('Gulf Star Trading')
  await expect(pop(page).getByRole('option', { name: /\+ New supplier/ })).toHaveCount(1)
  // Enter with no match takes the only row left, "+ New supplier": the popup opens over the order with the typed name
  await page.keyboard.press('Enter')
  await expect(page.locator('.drawer.drawer-quick').last().locator('h2')).toHaveText('New supplier')
  await expect(page.locator('.drawer.drawer-quick').last().locator('.field', { hasText: 'Company name' }).locator('input')).toHaveValue('Gulf Star Trading')
  await shot(page, '705-search-no-match-new-supplier')
})

test('sales: a sales order by search (customer, warehouse, item) is confirmed on the server', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await pick(page, page.getByTestId('so-customer'), 'desert', 'Desert Rose Interiors', { shotName: '706-search-customer-sales' })
  await pick(page, page.getByTestId('so-wh'), 'dubai main', /Dubai Main Warehouse/)
  await expect(page.getByTestId('so-wh')).toHaveValue('WH-DXB-MAIN')
  await pick(page, page.getByTestId('line-add-item'), '12', /^LED-12 ·/)
  await page.getByTestId('so-save').click()
  await page.getByTestId('so-submit').click() // PROfix concept: Save makes a draft, Submit moves it on
  await okToast(page, /Sales order SO-\d{4}-\d{5} confirmed/)
  await shot(page, '707-search-sales-order-confirmed')
})

test('owner then finance: an invoice raised by search is received by search, then a manual journal by account search; all post on the server', async ({ page }) => {
  // the owner raises a direct invoice, every pick by typing
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await pick(page, page.getByTestId('so-customer'), 'rose', 'Desert Rose Interiors')
  await pick(page, page.getByTestId('so-wh'), 'main', /Dubai Main Warehouse/)
  await pick(page, page.getByTestId('line-add-item'), 'led-12', /^LED-12 ·/)
  await page.getByTestId('inv-save').click()
  await okToast(page, /Sales invoice INV-\d{4}-\d{5} raised/)
  const due = (await apiGet<{ docNo: string; customerName: string; outstanding: string }[]>(page, '/sales-invoices')).find(i => i.customerName === 'Desert Rose Interiors' && Number(i.outstanding) > 0)!
  // finance receives it
  await signIn(page, 'arjun')
  await page.keyboard.press('F6')
  const cust = page.getByTestId('rcpt-customer')
  await pick(page, cust, 'desert ro', 'Desert Rose Interiors', { shotName: '708-search-receipt-customer-finance' })
  await page.getByTestId(`rcpt-tick-${due.docNo}`).check()
  await page.getByTestId('rcpt-save').click()
  await okToast(page, 'recorded against')
  expect(Number((await apiGet<{ docNo: string; outstanding: string }[]>(page, '/sales-invoices')).find(i => i.docNo === due.docNo)!.outstanding)).toBe(0)
  for (let k = 0; k < 4 && await page.locator('.drawer').count(); k++) await page.keyboard.press('Escape')
  // the journal: accounts found by part of their name
  await page.keyboard.press('F7')
  const memo = `Search pick journal ${Date.now() % 100000}`
  await page.getByTestId('jv-memo').fill(memo)
  const line1 = page.getByRole('combobox', { name: 'Account line 1' })
  await pick(page, line1, '6100', /6100/, { shotName: '709-search-journal-account' })
  await expect(line1).toHaveValue('6100')
  await page.getByTestId('jv-dr-0').fill('120')
  const line2 = page.getByRole('combobox', { name: 'Account line 2' })
  await pick(page, line2, '1110', /1110/)
  await expect(line2).toHaveValue('1110')
  await page.getByTestId('jv-cr-1').fill('120')
  if (await page.getByTestId('jv-branch').count()) await pick(page, page.getByTestId('jv-branch'), 'dub', 'Dubai')
  await page.getByTestId('jv-save').click()
  await okToast(page, /Journal JV-\S+ posted/)
  const rows = (await apiGet<{ narration: string; account: string; debit: string; credit: string }[]>(page, '/journals?sourceType=manual&limit=500')).filter(r => r.narration === memo)
  expect(rows.map(r => `${r.account}:${r.debit}:${r.credit}`).sort()).toEqual(['1110:0.00:120.00', '6100:120.00:0.00'])
  await shot(page, '710-search-journal-posted')
})

test('warehouse: the Sharjah storekeeper writes off a breakage picking the warehouse, damage type and item by search', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/damage')
  await page.getByTestId('dmg-new').click()
  await pick(page, page.getByTestId('ste-wh'), 'shar', /Sharjah/, { shotName: '711-search-damage-storekeeper' })
  await expect(page.getByTestId('ste-wh')).toHaveValue('WH-SHJ')
  const dt = page.getByTestId('ste-damage-type')
  const second = (await dt.locator('option').nth(1).innerText()).trim()
  await pick(page, dt, second.slice(0, 4), second)
  await page.getByTestId('ste-reason').fill('Box crushed in the van')
  await pick(page, page.getByTestId('line-add-item'), 'led-12', /^LED-12 ·/)
  await page.getByTestId('qty-LED-12').fill('1')
  await page.getByTestId('ste-save').click()
  await okToast(page, /Damage ADJ-\S+ written off/)
  await shot(page, '712-search-damage-posted')
})

test('HR with the keyboard: Space opens the list, typing filters, arrows move, Enter picks; leave is requested on the server', async ({ page }) => {
  await signIn(page, 'mariam')
  await page.goto('/#/hr/leave')
  await page.getByTestId('lv-new').click()
  const emp = page.getByTestId('lv-emp')
  // an employee still on the books, not the first one already shown (other specs settle some people)
  // (the last row is "+ New employee…" for HR, so the last real employee is taken)
  const who = (await emp.locator('option:not([value="__new_employee"])').last().innerText()).trim()
  const name = who.split(' · ')[1]!
  await emp.focus()
  await page.keyboard.press(' ')
  await expect(pop(page)).toBeVisible()
  await page.keyboard.type(name.split(' ')[0]!.toLowerCase())
  await shot(page, '713-search-employee-keyboard-hr')
  await page.keyboard.press('Enter')
  await expect(pop(page)).toHaveCount(0)
  await expect(chosen(emp)).toHaveText(who)
  await expect(emp).toBeFocused() // focus goes back to the field, so Tab carries on through the form
  const type = page.getByTestId('lv-type')
  await type.focus()
  await page.keyboard.press('Alt+ArrowDown')
  await page.keyboard.type('unp')
  await page.keyboard.press('Enter')
  await expect(type).toHaveValue('Unpaid')
  await type.focus()
  await page.keyboard.press('F4')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  await expect(type).toHaveValue('Sick')
  await pick(page, type, 'ann', 'Annual')
  const d = new Date(Date.now() + 4 * 3600000); d.setUTCDate(d.getUTCDate() + 40)
  while (d.getUTCDay() % 6 === 0) d.setUTCDate(d.getUTCDate() + 1)
  const day = d.toISOString().slice(0, 10)
  await page.getByTestId('lv-from').fill(day)
  await page.getByTestId('lv-to').fill(day)
  await page.getByTestId('lv-note').fill('Family visit')
  await page.getByTestId('lv-save').click()
  await okToast(page, new RegExp(`LV-.*annual leave requested for ${name}`))
  await shot(page, '714-search-leave-requested')
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('a tap opens the list as a sheet from the bottom with the search on top; a sales order is confirmed from the phone', async ({ page }) => {
    await signIn(page, 'aisha')
    await page.goto('/#/sales/orders')
    await page.getByRole('button', { name: 'New sales order' }).click()
    const cust = page.getByTestId('so-customer')
    await cust.tap()
    await expect(pop(page)).toHaveClass(/ss-sheet/)
    const box = await pop(page).boundingBox()
    expect(Math.round(box!.width)).toBe(390)
    expect(Math.round(box!.y + box!.height)).toBe(844) // sits on the bottom edge
    await searchBox(page).fill('desert')
    await shot(page, '715-search-phone-sheet')
    await pop(page).getByRole('option', { name: 'Desert Rose Interiors' }).tap()
    await expect(chosen(cust)).toHaveText('Desert Rose Interiors')
    // a tap outside the sheet closes it and keeps the value
    await page.getByTestId('so-wh').tap()
    await expect(pop(page)).toBeVisible()
    await page.locator('.ss-backdrop').tap({ position: { x: 195, y: 40 } })
    await expect(pop(page)).toHaveCount(0)
    await pick(page, page.getByTestId('so-wh'), 'dubai main', /Dubai Main Warehouse/, { tap: true })
    await pick(page, page.getByTestId('line-add-item'), 'led-12', /^LED-12 ·/, { tap: true })
    await page.getByTestId('so-save').click()
    await page.getByTestId('so-submit').click() // PROfix concept: Save makes a draft, Submit moves it on
    await okToast(page, /Sales order SO-\d{4}-\d{5} confirmed/)
    await shot(page, '716-search-phone-order-confirmed')
    // the page is never wider than the phone with the sheet open
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  })
})
