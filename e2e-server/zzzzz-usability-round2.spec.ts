import { test, expect, type Page } from '@playwright/test'
import { showAllHome } from './home-open'
import { partyTab } from './party-helpers'
import { addItem } from './add-item'

/* Usability audit, round 2 (9 Dec, server build): every form asks before throwing typing away; a failed save marks the
   fields it names; a session that ends keeps the open work; a row opens its document; phone lists read as cards; three
   more starting roles; plain words for short forms; day-first dates; the employee form as a popup; "Ageing";
   the numbers before the AI tiles. Runs last; it makes its own records. */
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
const drawer = (page: Page) => page.locator('.drawer').last()

test('UX-003 and UX-004: a typed form asks before closing; a failed save outlines the missing fields and puts the cursor in the first', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/masters/customers')
  // untouched: closes at once
  await page.getByRole('button', { name: /New customer/ }).click()
  await expect(drawer(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('discard-keep')).toHaveCount(0)
  await expect(page.locator('.drawer')).toHaveCount(0)
  // a failed save: the missing fields are outlined and the first has the cursor
  await page.getByRole('button', { name: /New customer/ }).click()
  await page.getByTestId('party-save').click()
  await expect(page.locator('.toast').last()).toContainText('Fill in the required fields')
  const name = drawer(page).getByTestId('party-name')
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  await expect(name).toBeFocused()
  // company name, phone, (round 3, 13 Dec) TRN and address line 1 of a VAT-registered company, and (25 Dec) contact person and email; city and emirate start filled in
  await expect(drawer(page).locator('.field-invalid')).toHaveCount(7) // 26 Dec: the trade licence expiry too
  await shot(page, 'ub-01-required-fields-marked')
  // typing takes the mark away
  await name.fill('Round Two Trading')
  await expect(name).not.toHaveAttribute('aria-invalid', 'true')
  // typed and not saved: Esc asks; Keep editing keeps the text
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('discard-keep')).toBeVisible()
  await shot(page, 'ub-02-discard-question')
  await page.getByTestId('discard-keep').click()
  await expect(name).toHaveValue('Round Two Trading')
  // Esc twice discards
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(page.locator('.drawer')).toHaveCount(0)
})

test('UX-022: the session ends while a quotation is open: sign in again over it, and the typed quotation is still there to save', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  await addItem(page, 'LED-12')
  // the session ends (signed out elsewhere, or timed out)
  await page.context().clearCookies()
  await page.getByTestId('inv-save').click()
  await expect(page.getByTestId('session-held')).toBeVisible()
  await expect(page.locator('.toast').last()).toContainText('Your session ended')
  await shot(page, 'ub-03-session-ended-sign-in-over-work')
  await page.getByTestId('login-email').fill('layla@marwacoast.example')
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('session-held')).toHaveCount(0)
  await expect(page.getByTestId('so-customer')).toHaveValue('c2')
  await expect(drawer(page)).toContainText('LED-12')
  await shot(page, 'ub-04-work-kept-after-sign-in')
  await page.getByTestId('inv-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Sales invoice INV-\d{4}-\d{5} raised/)
})

test('UX-013 and UX-012: a click on the customer in an invoice row opens the invoice; the arrow opens the customer; on a phone the list reads as cards', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  const row = page.locator('tr.clickable', { hasText: 'Desert Rose Interiors' }).first()
  await row.locator('.profile-inline').click()
  await expect(drawer(page)).toContainText(/INV-/)
  await expect(page.locator('.drawer')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await row.getByTestId('profile-link-customers').click()
  await expect(drawer(page)).toContainText('Desert Rose Interiors')
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/#/sales/invoices')
  const td = page.locator('.dt-cardable tbody tr').first().locator('td').first()
  await expect(td).toBeVisible()
  expect(await td.evaluate(el => getComputedStyle(el).display)).toBe('flex')
  const wrap = page.locator('.dt-cardable').first()
  expect(await wrap.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await shot(page, 'ub-05-phone-invoices-as-cards')
})

test('UX-020, UX-009, UX-027, UX-016, UX-024: three more roles; short forms explained; Ageing; enquiry funnel; numbers before AI tiles', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/settings/users')
  for (const r of ['Branch Manager', 'Purchaser', 'User Administrator']) await expect(page.locator('.role-tabs')).toContainText(r)
  await shot(page, 'ub-06-new-roles')
  await page.goto('/#/procurement/lcs')
  await expect(page.getByTestId('page-abbr')).toContainText('letter of credit')
  await page.goto('/#/reports/library')
  await expect(page.locator('main')).not.toContainText(/\bAging\b/)
  await page.goto('/#/reports/insights')
  await expect(page.locator('main')).toContainText('Enquiry funnel')
  const order = await page.evaluate(() => {
    const k = document.querySelector('main .kpis'); const a = document.querySelector('main [data-testid="ai-highlights"]')
    return k && a ? !!(k.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING) : null
  })
  expect(order).toBe(true)
  await shot(page, 'ub-07-insights-numbers-first')
})

test('UX-025, UX-019, UX-021: the employee form is a popup with day-first dates; the invoice ships from the main Dubai store for the owner', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/hr/employees')
  await page.getByTestId('emp-new').click()
  await expect(page.getByTestId('emp-pop')).toBeVisible()
  await page.getByTestId('emp-join').fill('2026-12-01')
  await expect(page.getByTestId('emp-pop').getByTestId('field-date').first()).toHaveText('01 Dec 2026')
  await shot(page, 'ub-08-employee-popup-day-first')
  await page.getByTestId('emp-pop').getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByTestId('emp-pop')).toHaveCount(0)
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await expect(page.getByTestId('so-wh')).toHaveValue('WH-DXB-MAIN')
})

test('UX-015 and UX-014 (owner\'s choice 9 Dec): the role dashboard is part of Home and old Dashboard links open Home; optional customer and item fields fold under More details', async ({ page }) => {
  for (const who of ['arjun', 'aisha', 'yousuf']) {
    await signIn(page, who)
    await page.goto('/#/reports/home')
    await showAllHome(page)
    await expect(page.getByTestId('home-dash')).toBeVisible()
    await expect(page.getByTestId('home-more-overview')).toHaveCount(0)
    await page.goto('/#/reports/overview')
    await expect(page.getByTestId('home-page')).toBeVisible()
    await expect(page.locator('main h1')).toHaveCount(1)
    if (who === 'arjun') await shot(page, 'ub-09-home-with-role-figures')
  }
  await signIn(page, 'layla')
  // BRD BR-04: the customer form is in the client's order, Customer information, Address, Finance, E-Invoice / Tax Fields
  await page.goto('/#/masters/customers')
  await page.getByRole('button', { name: /New customer/ }).click()
  // BRD v1.3 (BR-75): one page; who they are with the address under the name, then Tax / E-Invoice, Finance and More
  const heads = await drawer(page).locator('[data-testid^="party-seg-"]').evaluateAll(es => es.map(e => e.getAttribute('data-testid')))
  expect(heads).toEqual(['party-seg-basic', 'party-seg-tax', 'party-seg-finance', 'party-seg-more'])
  await shot(page, 'ub-10-new-customer-sections')
  await page.keyboard.press('Escape')
  // a supplier has the same page: every address field sits under the name, nothing waits behind a tab (BRD v1.3 BR-78)
  await page.goto('/#/masters/suppliers')
  await page.getByRole('button', { name: /New supplier/ }).click()
  await expect(drawer(page).getByTestId('party-jump-basic')).toBeVisible()
  await expect(drawer(page).getByTestId('party-address2')).toBeVisible()
  await partyTab(drawer(page), 'address')
  await expect(drawer(page).getByTestId('party-address2')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.goto('/#/inventory/items')
  await page.getByRole('button', { name: 'New item' }).click()
  // the item form is one page now (BRD v1.3 BR-85 to BR-87, 15 Dec; tabs from 13 Dec): a new item opens at Item
  // information, and the optional fields wait in the More segment further down, one press away on the jump bar
  await expect(drawer(page).getByTestId('form-jump')).toBeVisible()
  await expect(drawer(page).getByTestId('item-sku')).toBeInViewport()
  await expect(drawer(page).getByTestId('item-more')).not.toBeInViewport()
})
