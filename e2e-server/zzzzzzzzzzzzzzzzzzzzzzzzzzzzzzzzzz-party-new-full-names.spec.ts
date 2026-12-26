import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'
import { completeTax } from './party-helpers'

/* 20 Dec (client): "customer/supplier don't have +new button in any of the forms" and "in every screen customers/supplier
   name should show complete".
   1. "+ New customer" and "+ New supplier" are back on documents, as a popup over the document, for the roles that may
      create them. BRD BR-07 (pick-only) is now a company switch in Settings, off by default; switched on, no role sees
      "+ New" for customers or suppliers on a document.
   2. A long customer or supplier name shows in full: in the chosen dropdown value, on a phone's document and party panel
      headers, in Home's overdue links and top customers chart, and in report filters. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const NEW = '__new__'
const uniq = () => String(Date.now()).slice(-6)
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
const popup = (page: Page) => page.locator('.drawer.drawer-quick').last()
/** the switch, as the Owner sets it (the API the Settings checkbox calls) */
const setPickOnly = async (page: Page, on: boolean) => expect((await page.request.put('/api/company/party-new', { data: { pickOnly: on } })).ok()).toBe(true)
/** the full name is on screen and nothing that shows it is cut short */
const notCut = async (page: Page, text: string) => {
  const cut = await page.evaluate(t => {
    const bad: string[] = []
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      if (!el.childNodes.length || ![...el.childNodes].some(n => n.nodeType === 3 && (n.nodeValue ?? '').includes(t.slice(0, 20)))) continue
      const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2) continue
      const cs = getComputedStyle(el)
      if (/hidden|clip/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1) bad.push(`${el.className} clipped`)
      if (!(el.textContent ?? '').replace(/\s+/g, ' ').includes(t) && !(el.parentElement?.textContent ?? '').includes(t.split(' ').slice(-2).join(' '))) bad.push(`${el.className} short: ${el.textContent}`)
    }
    return bad
  }, text)
  expect(cut, `cut: ${cut.join('; ')}`).toEqual([])
}

// long enough to need two lines in the widest box
const LONG_C = (n: string) => `Al Mansoori Engineering and General Contracting Company LLC ${n} Jebel Ali Free Zone Industrial Projects and Maintenance Branch`
const LONG_S = (n: string) => `Emirates Industrial Cables and Electrical Supplies Trading LLC ${n} Musaffah Abu Dhabi Industrial Projects and Maintenance Branch`

test('Owner: "+ New customer" on the invoice and "+ New supplier" on the purchase order open a popup over the document; the long new name is picked and shown in full', async ({ page }) => {
  const n = uniq()
  await signIn(page, 'layla')
  await setPickOnly(page, false)
  // Settings: the switch, on by default
  await page.goto('/#/settings/company')
  await expect(page.getByTestId('company-party-new')).toBeChecked()
  await page.getByTestId('company-party-new').scrollIntoViewIfNeeded()
  await shot(page, 'pn-01-settings-switch-on')
  // invoice: pick the warehouse first, then "+ New customer"
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await expect(page.getByTestId('so-customer').locator(`option[value="${NEW}"]`)).toHaveText('+ New customer…')
  await page.getByTestId('so-customer').selectOption(NEW)
  await expect(popup(page).locator('h2')).toHaveText('New customer')
  await expect(page.locator('[data-under] .drawer h2').first()).toHaveText('New sales invoice')
  await popup(page).locator('.field', { hasText: 'Company name' }).locator('input').fill(LONG_C(n))
  await popup(page).getByTestId('party-phone').fill('+971 4 555 0123')
  await completeTax(popup(page))
  await shot(page, 'pn-02-invoice-new-customer-popup')
  await popup(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.locator('.drawer-quick')).toHaveCount(0)
  await expect(page.getByTestId('so-customer').locator('option:checked')).toContainText(LONG_C(n))
  // the warehouse picked before the popup is kept
  await expect(page.getByTestId('so-wh')).toHaveValue('WH-DXB-MAIN')
  // the chosen long name shows in full over the dropdown, on more than one line
  await expect(page.getByTestId('so-customer-full')).toHaveText(LONG_C(n))
  await notCut(page, LONG_C(n))
  await shot(page, 'pn-03-invoice-new-customer-picked-full-name')
  await addItem(page, 'LED-12')
  await page.getByTestId('inv-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Sales invoice INV-\d{4}-\d{5} raised/)
  await closeAll(page)
  // purchase order: "+ New supplier"
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  await expect(page.getByTestId('po-supplier').locator(`option[value="${NEW}"]`)).toHaveText('+ New supplier…')
  await page.getByTestId('po-supplier').selectOption(NEW)
  await expect(popup(page).locator('h2')).toHaveText('New supplier')
  await expect(page.locator('[data-under] .drawer h2').first()).toHaveText('New purchase order')
  await popup(page).locator('.field', { hasText: 'Company name' }).locator('input').fill(LONG_S(n))
  await popup(page).getByTestId('party-phone').fill('+971 2 555 0456')
  await completeTax(popup(page))
  await shot(page, 'pn-04-po-new-supplier-popup')
  await popup(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.locator('.drawer-quick')).toHaveCount(0)
  await expect(page.getByTestId('po-supplier').locator('option:checked')).toContainText(LONG_S(n))
  await expect(page.getByTestId('po-supplier-full')).toHaveText(LONG_S(n))
  await notCut(page, LONG_S(n))
  await shot(page, 'pn-05-po-new-supplier-picked-full-name')
  await closeAll(page)
  // the Masters lists hold both
  const got = await (await page.request.get(`/api/customers?active=all&q=${encodeURIComponent(n)}`)).json() as { name: string }[] | { rows: { name: string }[] }
  expect((Array.isArray(got) ? got : got.rows).some(c => c.name === LONG_C(n))).toBe(true)
})

test('roles: "+ New customer" / "+ New supplier" only for roles that may create them', async ({ page }) => {
  // Sales (Dubai and Abu Dhabi) may create customers: the invoice and quotation offer it
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await expect(page.getByTestId('so-customer').locator(`option[value="${NEW}"]`)).toHaveCount(1)
  await shot(page, 'pn-06-sales-invoice-new-customer-offered')
  await closeAll(page)
  // Sales cannot reach the Settings switch
  expect((await page.request.put('/api/company/party-new', { data: { pickOnly: true } })).status()).toBe(403)
  await signOut(page)
  // Finance: views customers and suppliers but may not create them
  await signIn(page, 'arjun')
  await page.goto('/#/finance/bills'); await page.getByTestId('bill-new').click()
  await page.getByRole('tab', { name: 'Expense (no PO)' }).click()
  await expect(page.getByTestId('bill-supplier').locator(`option[value="${NEW}"]`)).toHaveCount(0)
  await shot(page, 'pn-07-finance-bill-no-new-supplier')
  await closeAll(page)
  await signOut(page)
  // Warehouse (Sharjah): no customer or supplier rights, so no "+ New" on a goods receipt
  await signIn(page, 'yousuf')
  await page.goto('/#/procurement/receipts')
  await page.getByTestId('grn-new').click()
  await page.getByTestId('pick-without-btn').click()
  await expect(page.getByTestId('grn-supplier')).toBeVisible()
  await expect(page.getByTestId('grn-supplier').locator(`option[value="${NEW}"]`)).toHaveCount(0)
  await shot(page, 'pn-08-warehouse-grn-no-new-supplier')
  await closeAll(page)
  await signOut(page)
})

test('Settings switch on (BR-07): no role sees "+ New" for customers or suppliers on documents; Alt+C opens nothing; switching back brings it back', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/settings/company')
  await page.getByTestId('company-party-new').scrollIntoViewIfNeeded()
  await page.getByTestId('company-party-new').click()
  await expect(page.locator('.toast').last()).toContainText('only picked on documents')
  await expect(page.getByTestId('company-party-new')).not.toBeChecked()
  await shot(page, 'pn-09-settings-switch-off')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await expect(page.getByTestId('so-customer').locator(`option[value="${NEW}"]`)).toHaveCount(0)
  await page.getByTestId('so-customer').focus()
  await page.keyboard.press('Alt+c')
  await expect(page.locator('.drawer-quick')).toHaveCount(0)
  // items keep their "+ New"
  await expect(page.getByTestId('line-add-item').locator(`option[value="${NEW}"]`)).toHaveCount(1)
  await shot(page, 'pn-10-switch-off-invoice-pick-only')
  await closeAll(page)
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  await expect(page.getByTestId('po-supplier').locator(`option[value="${NEW}"]`)).toHaveCount(0)
  await closeAll(page)
  await signOut(page)
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await expect(page.getByTestId('so-customer').locator(`option[value="${NEW}"]`)).toHaveCount(0)
  await shot(page, 'pn-11-switch-off-sales-pick-only')
  await signOut(page)
  // back on
  await signIn(page, 'layla')
  await page.goto('/#/settings/company')
  await page.getByTestId('company-party-new').scrollIntoViewIfNeeded()
  await page.getByTestId('company-party-new').click()
  await expect(page.locator('.toast').last()).toContainText('now offer')
  await expect(page.getByTestId('company-party-new')).toBeChecked()
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await expect(page.getByTestId('so-customer').locator(`option[value="${NEW}"]`)).toHaveCount(1)
  // Alt+C opens the popup again
  await page.getByTestId('so-customer').focus()
  await page.keyboard.press('Alt+c')
  await expect(popup(page).locator('h2')).toHaveText('New customer')
  await closeAll(page)
})

test('long names in full: Home top customers, a phone invoice and customer panel, report and statement lists', async ({ page }) => {
  // an invoice, Home, a phone view and two reports: past the default minute once a long run has filled the database
  test.setTimeout(120_000)
  const n = uniq()
  await signIn(page, 'layla')
  const c = await (await page.request.post('/api/customers', { data: { name: LONG_C(n), phone: '+971 4 555 0177', city: 'Dubai', creditDays: 0 } })).json() as { id: string }
  // 40 LED-12 in Dubai Main for this invoice, however much earlier spec files have already sold from it
  expect((await page.request.post('/api/adjustments', { data: { wh: 'WH-DXB-MAIN', reason: 'found', lines: [{ sku: 'LED-12', qty: 40, unitCost: 10 }] } })).ok()).toBe(true)
  // an invoice for the long-named customer
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption(c.id)
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  await page.getByRole('dialog').locator('input[type=number]').first().fill('40')
  // a high price, so this customer leads Top customers however much else was sold in the period
  await page.getByRole('dialog').locator('input[type=number]').nth(1).fill('25000')
  await page.getByTestId('inv-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Sales invoice INV-\d{4}-\d{5} raised/)
  await closeAll(page)
  // Home, Top customers: the whole name on the chart, wrapped onto lines
  await page.goto('/#/reports/home')
  await page.getByRole('tab', { name: 'Sales and profit' }).click()
  const tick = page.locator(`svg text[data-full-name="${LONG_C(n)}"]`).first()
  await tick.scrollIntoViewIfNeeded()
  await expect(tick).toBeVisible()
  await expect(tick).not.toContainText('…')
  expect((await tick.locator('tspan').allTextContents()).join(' ')).toBe(LONG_C(n))
  await shot(page, 'pn-12-home-top-customers-full-name')
  // statement of account list: the chosen name over the list in full
  await page.goto('/#/finance/statements')
  await page.getByTestId('soa-party').selectOption(c.id)
  await expect(page.getByTestId('soa-party-full')).toHaveText(LONG_C(n))
  await shot(page, 'pn-13-statement-customer-full-name')
  // a phone: the invoice panel's subtitle and the customer's own panel show the name in full
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/#/sales/invoices')
  await page.locator('table tbody tr', { hasText: n }).first().locator('td').first().click()
  await expect(page.locator('.drawer .drawer-sub').first()).toContainText(LONG_C(n))
  await notCut(page, LONG_C(n))
  await shot(page, 'pn-14-phone-invoice-header-full-name')
  await closeAll(page)
  await page.goto(`/#/masters/customers`)
  await page.locator('table tbody tr, .card-row', { hasText: n }).first().click()
  await expect(page.locator('.drawer-head h2 .party-title-name').first()).toContainText(LONG_C(n))
  await notCut(page, LONG_C(n))
  await shot(page, 'pn-15-phone-customer-panel-full-name')
  await closeAll(page)
})
