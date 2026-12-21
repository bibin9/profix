import { test, expect, type Page, type Locator } from '@playwright/test'

/*
 * Spell check and auto correction in description boxes (owner's ask, 16 Dec: "Can we add spell check in description
 * fields", "And auto correction"). Every free-text box (description, notes, reason, details, what for, message) is
 * marked spellcheck="true" with autocorrect and autocapitalize; codes, names, numbers, references and search boxes are
 * not. Typing a common slip and finishing the word corrects it, a note says so, Backspace puts it back, and the saved
 * record keeps the corrected text. As Owner, Sales, Finance, Warehouse and HR, and on a phone. Screenshots go to SHOTS.
 */
const PW = 'Profix-e2e-2026'
const DIR = process.env.SHOTS
const shot = async (page: Page, name: string) => { if (DIR) await page.screenshot({ path: `${DIR}/${name}.png` }) }
const dr = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const note = (page: Page) => page.getByTestId('autocorrect-note')
const n = String(Date.now()).slice(-6)
async function signIn(page: Page, who: string) {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  const me = await (await page.request.get('/api/auth/me')).json() as { company?: { id: string } }
  if (me.company?.id !== 'marwa') { await page.request.post('/api/auth/switch', { data: { companyId: 'marwa' } }); await page.reload() }
}
const box = (scope: Locator, label: string) => scope.locator(`.field[data-label="${label}"]`).locator('input, textarea').first()
async function checked(l: Locator) {
  await expect(l).toHaveAttribute('spellcheck', 'true')
  await expect(l).toHaveAttribute('autocorrect', 'on')
  await expect(l).toHaveAttribute('autocapitalize', 'sentences')
}
const notChecked = async (l: Locator) => expect(l).not.toHaveAttribute('spellcheck', 'true')
/** Type like a person, key by key, so each finished word is looked at. */
const typeIn = async (l: Locator, text: string) => { await l.click(); await l.pressSequentially(text) }

test.describe.configure({ mode: 'serial' })
test.beforeAll(async ({ playwright }) => {
  const r = await playwright.request.newContext({ baseURL: 'http://localhost:4100' })
  await r.post('/api/auth/login', { data: { email: 'layla@marwacoast.example', password: PW } })
  await r.post('/api/lists/brand', { data: { name: 'E2E Brand' } })
  await r.dispose()
})
test.beforeEach(async ({ page }) => { page.on('pageerror', e => { throw e }) })

test('Owner: new item: Description is spell checked, codes are not; slips are corrected as typed and saved corrected', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/inventory/items')
  await page.getByRole('button', { name: 'New item' }).click()
  const desc = dr(page).getByTestId('item-desc')
  await checked(desc)
  for (const id of ['item-sku', 'item-barcode', 'item-hs', 'item-part']) await notChecked(dr(page).getByTestId(id))
  await notChecked(box(dr(page), 'Item name'))
  await dr(page).getByTestId('item-sku').fill(`SPL-${n}`)
  await box(dr(page), 'Item name').fill(`Spell panel ${n}`)
  await typeIn(desc, 'Teh panel is recieved with a 3 year gaurantee')
  await expect(desc).toHaveValue('The panel is received with a 3 year gaurantee')
  await desc.press('.')
  await expect(desc).toHaveValue('The panel is received with a 3 year guarantee.')
  await expect(note(page)).toContainText('Corrected “gaurantee” to “guarantee”. Backspace to undo')
  await shot(page, 'sc-01-owner-item-description-corrected')
  // Backspace straight after puts back what was typed, and that word is then left alone in this box
  await desc.press('Backspace')
  await expect(desc).toHaveValue('The panel is received with a 3 year gaurantee.')
  await expect(note(page)).toContainText('Kept “gaurantee” as typed')
  await shot(page, 'sc-02-owner-backspace-undoes')
  await desc.press('End'); await desc.pressSequentially(' New gaurantee ')
  await expect(desc).toHaveValue('The panel is received with a 3 year gaurantee. New gaurantee ')
  await desc.fill('')
  await typeIn(desc, 'Slim panel, teh best for offices. FC-TEH stays ')
  await expect(desc).toHaveValue('Slim panel, the best for offices. FC-TEH stays ')
  await dr(page).getByTestId('item-brand').selectOption({ label: 'E2E Brand' })
  await dr(page).getByTestId('item-save').click()
  await expect(toast(page)).toContainText(`Item SPL-${n} created`)
  const it = await (await page.request.get(`/api/items/SPL-${n}`)).json() as { description: string }
  expect(it.description).toBe('Slim panel, the best for offices. FC-TEH stays')
  await shot(page, 'sc-03-owner-item-saved-corrected')
})

test('Owner: customer form: no box is spell checked (names, address, TRN, bank, codes)', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/masters/customers')
  await page.getByRole('button', { name: /^New customer$/ }).first().click()
  await expect(dr(page).getByTestId('party-name')).toBeVisible()
  expect(await dr(page).locator('input[spellcheck="true"], textarea[spellcheck="true"]').count()).toBe(0)
  await shot(page, 'sc-04-owner-customer-form-none-marked')
})

test('Sales: lead Notes and enquiry need are spell checked; typing corrects; search boxes are not', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/crm/leads')
  await page.getByRole('button', { name: /^New lead$/ }).first().click()
  const notes = box(dr(page), 'Notes')
  await checked(notes)
  await notChecked(dr(page).getByTestId('lead-name'))
  await notChecked(dr(page).getByTestId('lead-phone'))
  await notChecked(page.getByTestId('global-search'))
  await typeIn(notes, 'Needs a qoutation for 40 panels, i will call tommorow\n')
  await expect(notes).toHaveValue('Needs a quotation for 40 panels, I will call tomorrow\n')
  await shot(page, 'sc-05-sales-lead-notes-corrected')
  await page.goto('/#/sales/enquiries')
  await page.getByRole('button', { name: /^New enquiry$/ }).first().click()
  const need = dr(page).getByTestId('enq-subject')
  await checked(need)
  await typeIn(need, 'LED panels for teh new office ')
  await expect(need).toHaveValue('LED panels for the new office ')
  await shot(page, 'sc-06-sales-enquiry-need-corrected')
})

test('Finance: bill Description is checked, supplier invoice no. is not; receipt Reference is not', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/bills')
  await page.getByRole('button', { name: /^New bill$/ }).first().click()
  // with goods received and not billed the bill opens on "Match a purchase order"; the expense bill has the description
  const exp = dr(page).getByRole('tab', { name: 'Expense (no PO)' })
  if (await exp.isVisible()) await exp.click()
  const d = box(dr(page), 'Description')
  await checked(d)
  await notChecked(dr(page).getByTestId('bill-ref'))
  await typeIn(d, 'DEWA electrical maintainance ')
  await expect(d).toHaveValue('DEWA electrical maintenance ')
  await shot(page, 'sc-07-finance-bill-description-corrected')
  await page.goto('/#/finance/receipts')
  await page.getByRole('button', { name: /^New receipt$/ }).first().click()
  await notChecked(dr(page).getByTestId('rcpt-ref'))
})

test('Warehouse: transfer Note and damage Details are checked and corrected', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/transfers')
  await page.getByRole('button', { name: /^New transfer$/ }).first().click()
  const t = box(dr(page), 'Note')
  await checked(t)
  await expect(page.getByTestId('scan-input')).toHaveCount(0) // 17 Dec: no scan box, Add item takes the code
  await typeIn(t, 'Stock for teh Sharjah site ')
  await expect(t).toHaveValue('Stock for the Sharjah site ')
  await shot(page, 'sc-08-warehouse-transfer-note-corrected')
  await page.goto('/#/inventory/damage')
  await page.getByRole('button', { name: /^New damage entry$/ }).first().click()
  const d = dr(page).getByTestId('ste-reason')
  await checked(d)
  await typeIn(d, 'Carton damged in the rack ')
  await expect(d).toHaveValue('Carton damaged in the rack ')
  await shot(page, 'sc-09-warehouse-damage-details-corrected')
})

test('HR: leave Note is checked and corrected', async ({ page }) => {
  await signIn(page, 'mariam')
  await page.goto('/#/hr/leave')
  await page.getByRole('button', { name: /^New leave request$/ }).first().click()
  const l = page.getByTestId('lv-note')
  await checked(l)
  await typeIn(l, 'Family visit, back on wensday ')
  // not on the list: left alone for the browser to underline
  await expect(l).toHaveValue('Family visit, back on wensday ')
  await l.pressSequentially('or thursday ')
  await expect(l).toHaveValue('Family visit, back on wensday or Thursday ')
  await shot(page, 'sc-10-hr-leave-note-corrected')
})

test('Phone 390: lead Notes are checked and corrected', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'aisha')
  await page.goto('/#/crm/leads')
  await page.getByRole('button', { name: /^New lead$/ }).first().click()
  const notes = box(dr(page), 'Notes')
  await checked(notes)
  await typeIn(notes, 'Call teh buyer ')
  await expect(notes).toHaveValue('Call the buyer ')
  await shot(page, 'sc-11-phone-lead-notes-corrected')
})
