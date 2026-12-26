import { test, expect, type Page } from '@playwright/test'

/* Customer and supplier master, round 3 (13 Dec, owner's approved list): one layout for customers and suppliers, since
   BRD v1.3 (BR-75) on one page in segments with a jump bar instead of tabs; company or individual for both, with a title; the country fills the calling code, emirate and
   currency; the VAT status decides which tax and address fields are required, and UAE tax fields are optional outside
   the UAE; a record saved before opens with its gaps marked; a bill from a supplier not registered for VAT says so. */
const SHOTS = process.env.PARTY_SHOTS ?? 'test-results/party-tabs'
const n = String(Date.now()).slice(-6)
const trnOf = (k: number) => `1${String(Date.now()).slice(-9)}${String(k).padStart(5, '0')}`
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill('Profix-e2e-2026')
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const dr = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const shot = async (page: Page, name: string) => { await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
// BRD v1.3 (BR-75): the tabs became segments on one page; the jump bar goes to each ('address' is under the name, in basic)
const tab = (page: Page, k: string) => dr(page).getByTestId(`party-jump-${k === 'address' ? 'basic' : k}`)
const tabs = async (page: Page) => dr(page).locator('[data-testid^="party-jump-"]').evaluateAll(bs => bs.map(b => b.getAttribute('data-tab-for')))
const api = async <T,>(page: Page, path: string): Promise<T> => page.evaluate(async p => (await fetch(`/api${p}`, { credentials: 'include' })).json(), path)
type Row = { id: string; name: string; vatStatus: string; vatTreatment: string; trn: string | null; title: string; country: string; currency: string; tradeLicenceNo: string; foreignTaxNo: string; state: string; address: string }
const find = async (page: Page, kind: 'customers' | 'suppliers', name: string) => (await api<{ rows: Row[] }>(page, `/${kind}?active=all&limit=500&q=${encodeURIComponent(name)}`)).rows.find(r => r.name === name)
const open = async (page: Page, kind: 'customers' | 'suppliers') => {
  await page.goto(`/#/crm/${kind}`)
  await page.getByRole('button', { name: kind === 'customers' ? 'New customer' : 'New supplier' }).first().click()
  await expect(tab(page, 'basic')).toBeVisible()
}

test.describe.configure({ mode: 'serial' })

test('Owner: a new UAE company customer, VAT registered: four segments on one page, country fills calling code and emirate, TRN, address and emirate required', async ({ page }) => {
  await signIn(page, 'layla')
  await open(page, 'customers')
  expect(await tabs(page)).toEqual(['basic', 'tax', 'finance', 'more'])
  await expect(dr(page).getByTestId('party-country')).toHaveValue('AE')
  await expect(dr(page).getByTestId('party-phone-code')).toHaveValue('+971')
  await expect(dr(page).getByTestId('party-vat-status')).toHaveValue('registered')
  await expect(dr(page).getByTestId('party-state')).toHaveValue('Dubai')
  await shot(page, 'pt-01-customer-basic-tab')
  // nothing filled: the message names every required field and they are marked where they are
  await dr(page).getByTestId('party-save').click()
  await expect(toast(page)).toContainText('Fill in the required fields: Company name, Contact person, Phone, Email, TRN, Address line 1, Trade licence expiry.')
  await expect(dr(page).locator('.field-invalid')).toHaveCount(7)
  await shot(page, 'pt-02-customer-required-marked')
  await dr(page).getByTestId('party-name').fill(`Harbour Fitout LLC ${n}`)
  await dr(page).getByTestId('party-phone').fill('050 123 45'); await dr(page).getByTestId('party-phone').blur()
  await expect(dr(page).getByTestId('field-limit-error')).toContainText('9 digits for a mobile')
  await dr(page).getByTestId('party-phone').fill('050 123 4567')
  await expect(dr(page).getByTestId('field-limit-error')).toHaveCount(0)
  // picking Sharjah fills the emirate
  await dr(page).getByTestId('party-city').selectOption('Sharjah')
  await expect(dr(page).getByTestId('party-state')).toHaveValue('Sharjah')
  await dr(page).getByTestId('party-trn').fill('200123456789012')
  await expect(dr(page).getByTestId('party-trn-check')).toContainText('15 digits starting with 1')
  await shot(page, 'pt-03-trn-checked-as-typed')
  await dr(page).getByTestId('party-trn').fill(trnOf(1)); await dr(page).getByTestId('party-licence-expiry').fill('2099-06-30')
  await expect(dr(page).getByTestId('party-trn-check')).toHaveCount(0)
  await dr(page).getByTestId('party-address').fill('Al Khan Tower 2, Corniche St')
  await dr(page).getByTestId('party-contact-title').selectOption('Mrs')
  await dr(page).getByTestId('party-contact').fill('Noura Saeed'); await dr(page).getByTestId('party-email').fill('noura@harbour.example')
  // the other segments hold the rest, on the same page
  await tab(page, 'address').click(); await dr(page).getByTestId('party-pobox').fill('54321'); await shot(page, 'pt-04-address-tab')
  await tab(page, 'tax').click(); await expect(dr(page).getByTestId('party-trade-licence')).toBeVisible(); await shot(page, 'pt-05-tax-tab')
  await tab(page, 'finance').click(); await expect(dr(page).getByTestId('party-bank-name')).toBeVisible(); await shot(page, 'pt-06-finance-tab-with-bank')
  await tab(page, 'more').click(); await expect(dr(page).getByTestId('party-customerType')).toBeVisible(); await shot(page, 'pt-07-more-tab')
  await tab(page, 'basic').click()
  // round 7: plain Save now closes onto the list; "Save and add another" keeps a blank form, back at the top
  await dr(page).getByTestId('party-save-again').click()
  await expect(toast(page)).toContainText(`New customer created: Harbour Fitout LLC ${n}. Enter the next customer.`)
  await expect(dr(page).getByTestId('party-name')).toHaveValue('')
  await expect(dr(page).getByTestId('party-name')).toBeInViewport()
  await shot(page, 'pt-08-saved-next-blank')
  const c = await find(page, 'customers', `Harbour Fitout LLC ${n}`)
  expect(c).toMatchObject({ vatStatus: 'registered', vatTreatment: 'standard', state: 'Sharjah', address: 'Al Khan Tower 2, Corniche St' })
})

test('Owner: an individual customer needs a title; a new title is added from the form, picked and printed before the name', async ({ page }) => {
  await signIn(page, 'layla')
  await open(page, 'customers')
  await dr(page).getByTestId('party-type-individual').click()
  // an individual is not VAT registered by default, so no TRN is asked
  await expect(dr(page).getByTestId('party-vat-status')).toHaveValue('unregistered')
  await expect(dr(page).getByTestId('party-trn')).toHaveCount(0)
  await dr(page).getByTestId('party-first-name').fill('Rashid')
  await dr(page).getByTestId('party-last-name').fill(`Al Falasi ${n}`)
  await dr(page).getByTestId('party-phone').fill('055 765 4321'); await dr(page).getByTestId('party-email').fill('rashid@alfalasi.example'); await dr(page).getByTestId('party-address').fill('Villa 4, Al Barsha 2')
  await dr(page).getByTestId('party-save').click()
  await expect(toast(page)).toContainText('Fill in the required fields: Title.')
  await shot(page, 'pt-09-individual-title-required')
  const options = await dr(page).getByTestId('party-title').locator('option').allTextContents()
  expect(options.join('|')).toMatch(/Mr\|Mrs\|Ms\|Miss\|Dr\|Eng/)
  await dr(page).getByTestId('party-title').selectOption('__new__')
  await page.getByTestId('party-title-new-name').fill(`Sheikh ${n}`)
  await shot(page, 'pt-10-new-title-popup')
  await page.getByTestId('party-title-new-save').click()
  await expect(dr(page).getByTestId('party-title').locator('option:checked')).toHaveText(`Sheikh ${n}`)
  await expect(dr(page).getByTestId('party-first-name')).toHaveValue('Rashid')
  await tab(page, 'tax').click(); await dr(page).getByTestId('party-id-no').fill('784-1985-1234567-1'); await tab(page, 'basic').click()
  await dr(page).getByTestId('party-save').click()
  await expect(toast(page)).toContainText(`New customer created: Sheikh ${n} Rashid Al Falasi ${n}.`)
  const c = await find(page, 'customers', `Sheikh ${n} Rashid Al Falasi ${n}`)
  expect(c).toMatchObject({ title: `Sheikh ${n}`, vatStatus: 'unregistered' })
  await page.goto('/#/crm/titles')
  await expect(page.locator('main')).toContainText(`Sheikh ${n}`)
  await shot(page, 'pt-11-titles-master')
})

test('Sales: a customer in India: calling code, currency and "Outside UAE" follow the country; UAE tax fields optional and greyed; zero-rated', async ({ page }) => {
  await signIn(page, 'aisha')
  await open(page, 'customers')
  await dr(page).getByTestId('party-name').fill(`Mumbai Signs Pvt Ltd ${n}`)
  await dr(page).getByTestId('party-country').selectOption('IN')
  await expect(dr(page).getByTestId('party-phone-code')).toHaveValue('+91')
  await expect(dr(page).getByTestId('party-vat-status')).toHaveValue('outside')
  await expect(dr(page).getByTestId('party-vat-status')).toBeDisabled()
  await expect(dr(page).getByTestId('party-trn')).toHaveCount(0)
  await expect(dr(page).locator('.field', { hasText: 'GSTIN' })).toBeVisible()
  await dr(page).getByTestId('party-foreign-tax').fill('27ABCDE1234F1Z5')
  await dr(page).getByTestId('party-phone').fill('98450 12345'); await dr(page).getByTestId('party-contact').fill('Anil Shah'); await dr(page).getByTestId('party-email').fill('anil@mumbaisigns.example')
  await expect(dr(page).getByTestId('party-phone-check')).toHaveCount(0)
  // a city outside the list is added with + New
  if (await dr(page).getByTestId('party-city').locator('option[value="Mumbai"]').count()) await dr(page).getByTestId('party-city').selectOption('Mumbai')
  else { await dr(page).getByTestId('party-city').selectOption('__new__'); await page.getByTestId('party-city-new-name').fill('Mumbai'); await page.getByTestId('party-city-new-save').click() }
  await shot(page, 'pt-12-india-customer-basic')
  await dr(page).getByTestId('party-save').click()
  await expect(toast(page)).toContainText('Fill in the required fields: Address line 1.')
  await dr(page).getByTestId('party-address').fill('12 MG Road, Fort')
  await tab(page, 'tax').click()
  await expect(dr(page).getByTestId('party-uae-only-note')).toBeVisible()
  await expect(dr(page).getByTestId('party-uae-only').first()).toBeVisible()
  await shot(page, 'pt-13-india-tax-tab-greyed')
  await tab(page, 'finance').click()
  await expect(dr(page).getByTestId('party-currency')).toHaveValue('INR')
  await shot(page, 'pt-14-india-currency-inr')
  await dr(page).getByTestId('party-save').click()
  await expect(toast(page)).toContainText(`New customer created: Mumbai Signs Pvt Ltd ${n}.`)
  const c = await find(page, 'customers', `Mumbai Signs Pvt Ltd ${n}`)
  expect(c).toMatchObject({ vatStatus: 'outside', vatTreatment: 'zero', country: 'IN', foreignTaxNo: '27ABCDE1234F1Z5', currency: 'INR' })
})

test('Owner: suppliers have the same segments; not registered needs the trade licence and no TRN; designated zone needs the free zone number', async ({ page }) => {
  await signIn(page, 'layla')
  await open(page, 'suppliers')
  expect(await tabs(page)).toEqual(['basic', 'tax', 'finance', 'more'])
  await expect(dr(page).getByTestId('party-type-individual')).toBeVisible()
  await dr(page).getByTestId('party-name').fill(`Small Works Trading ${n}`)
  await dr(page).getByTestId('party-phone').fill('06 555 0199')
  await dr(page).getByTestId('party-vat-status').selectOption('unregistered')
  await expect(dr(page).getByTestId('party-trn')).toHaveCount(0)
  await dr(page).getByTestId('party-save').click()
  await expect(toast(page)).toContainText('Fill in the required fields: Trade licence number, Trade licence expiry.')
  await shot(page, 'pt-15-supplier-unregistered-licence-required')
  await dr(page).getByTestId('party-trade-licence').fill(`TL-${n}`); await dr(page).getByTestId('party-licence-expiry').fill('2099-06-30')
  await dr(page).getByTestId('party-save-again').click()
  await expect(toast(page)).toContainText(`New supplier created: Small Works Trading ${n}.`)
  expect(await find(page, 'suppliers', `Small Works Trading ${n}`)).toMatchObject({ vatStatus: 'unregistered', tradeLicenceNo: `TL-${n}`, trn: null })
  // designated zone
  await dr(page).getByTestId('party-name').fill(`Jafza Cables FZE ${n}`)
  await dr(page).getByTestId('party-phone').fill('04 555 0177')
  await dr(page).getByTestId('party-vat-status').selectOption('designated_zone')
  await dr(page).getByTestId('party-trn').fill(trnOf(2)); await dr(page).getByTestId('party-licence-expiry').fill('2099-06-30')
  await dr(page).getByTestId('party-address').fill('JAFZA South, Plot S1')
  await dr(page).getByTestId('party-save').click()
  await expect(toast(page)).toContainText('Fill in the required fields: Free Zone Number.')
  await dr(page).getByTestId('party-free-zone-no').fill(`FZ-${n}`)
  await shot(page, 'pt-16-supplier-designated-zone')
  await dr(page).getByTestId('party-save-again').click()
  await expect(toast(page)).toContainText(`New supplier created: Jafza Cables FZE ${n}.`)
  // a supplier overseas is reverse charge
  await dr(page).getByTestId('party-name').fill(`Riyadh Steel Co ${n}`)
  await dr(page).getByTestId('party-country').selectOption('SA')
  await expect(dr(page).getByTestId('party-phone-code')).toHaveValue('+966')
  await expect(dr(page).getByTestId('party-vat-status')).toHaveValue('outside')
  await dr(page).getByTestId('party-phone').fill('11 555 0101')
  await dr(page).getByTestId('party-address').fill('King Fahd Road 1')
  if (await dr(page).getByTestId('party-city').locator('option[value="Riyadh"]').count()) await dr(page).getByTestId('party-city').selectOption('Riyadh')
  else { await dr(page).getByTestId('party-city').selectOption('__new__'); await page.getByTestId('party-city-new-name').fill('Riyadh'); await page.getByTestId('party-city-new-save').click() }
  await dr(page).getByTestId('party-save').click()
  await expect(toast(page)).toContainText(`New supplier created: Riyadh Steel Co ${n}.`)
  expect(await find(page, 'suppliers', `Riyadh Steel Co ${n}`)).toMatchObject({ vatStatus: 'outside', vatTreatment: 'overseas', country: 'SA' })
})

const OLD = `Before The Status ${n}`
test('Owner: a customer saved before opens with its gaps marked, and is saved once they are filled', async ({ page }) => {
  await signIn(page, 'layla')
  // a customer from before the VAT status, as an import leaves it: no TRN and no address
  const old = await page.request.post('/api/customers', { data: { name: OLD, contact: 'Mira Kapoor', phone: '+971 4 555 0162', email: 'mira@old.example', city: 'Dubai' } })
  expect(old.status(), await old.text()).toBe(200); await page.reload()
  await page.goto('/#/crm/customers')
  await page.getByPlaceholder('Filter this list…').fill(OLD)
  await page.locator('table.dt tbody tr').first().click()
  await page.getByRole('button', { name: 'Edit details' }).click()
  await expect(dr(page).getByTestId('party-old-gaps')).toContainText('Fill in TRN, Address line 1, Trade licence expiry')
  // the jump bar counts what is still missing in each segment: TRN in Tax / E-Invoice, address line 1 under the name
  await expect(tab(page, 'basic')).toContainText('missing')
  await expect(tab(page, 'tax')).toContainText('missing')
  await shot(page, 'pt-17-old-customer-gaps-marked')
  await dr(page).getByTestId('party-save').click()
  await expect(toast(page)).toContainText('Fill in the required fields: TRN, Address line 1, Trade licence expiry.')
  await dr(page).getByTestId('party-trn').fill(trnOf(3)); await dr(page).getByTestId('party-licence-expiry').fill('2099-06-30')
  await dr(page).getByTestId('party-address').fill('Al Quoz 3, Warehouse 14')
  await dr(page).getByTestId('party-save').click()
  await expect(toast(page)).toContainText('Saved.')
  await shot(page, 'pt-18-old-customer-saved')
  expect(await find(page, 'customers', OLD)).toMatchObject({ vatStatus: 'registered', address: 'Al Quoz 3, Warehouse 14' })
})

test('Finance: a new bill from a supplier not registered for VAT says so', async ({ page }) => {
  await signIn(page, 'arjun')
  const s = await find(page, 'suppliers', `Small Works Trading ${n}`)
  await page.goto('/#/finance/bills')
  await page.getByTestId('bill-new').click()
  await page.getByRole('tab', { name: 'Expense (no PO)' }).click()
  await dr(page).getByTestId('bill-supplier').selectOption(s!.id)
  await expect(dr(page).getByTestId('bill-unregistered')).toContainText('is not registered for VAT')
  await shot(page, 'pt-19-bill-unregistered-supplier')
  // a registered supplier: no note
  const reg = await find(page, 'suppliers', `Jafza Cables FZE ${n}`)
  await dr(page).getByTestId('bill-supplier').selectOption(reg!.id)
  await expect(dr(page).getByTestId('bill-unregistered')).toHaveCount(0)
})

test('Warehouse and HR: no New customer or New supplier for roles that may not create them', async ({ page }) => {
  for (const who of ['yousuf', 'mariam']) {
    await signIn(page, who)
    for (const kind of ['customers', 'suppliers'] as const) {
      await page.goto(`/#/crm/${kind}`)
      await page.waitForTimeout(600)
      await expect(page.getByRole('button', { name: kind === 'customers' ? 'New customer' : 'New supplier' })).toHaveCount(0)
    }
    await shot(page, `pt-20-${who}-no-new-party`)
  }
})

test('Phone (390 wide): the supplier form on one page fits the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  await open(page, 'suppliers')
  await shot(page, 'pt-21-phone-supplier-basic')
  const over = await dr(page).evaluate(d => d.scrollWidth - d.clientWidth)
  expect(over).toBeLessThanOrEqual(1)
  await tab(page, 'finance').click()
  await shot(page, 'pt-22-phone-supplier-finance')
})
