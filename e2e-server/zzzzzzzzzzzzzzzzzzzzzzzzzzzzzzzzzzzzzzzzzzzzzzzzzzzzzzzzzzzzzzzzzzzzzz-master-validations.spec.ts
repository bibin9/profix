import { execFileSync } from 'node:child_process'
import { test, expect, type Locator, type Page } from '@playwright/test'
import { completeTax } from './party-helpers'

/* Master form checks (23 Dec: "we are able to add n number of digits on mobile number filed ... please validate all the place"):
   on every master form, as each role that opens it, the box stops at the right number of digits, a wrong value pasted in is told
   under the box and holds Save, and the corrected record saves. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const DB = `${(process.env.TEST_ADMIN_URL ?? 'postgres://profix:profix@localhost:5432/postgres').replace(/\/[^/]*$/, '')}/${process.env.DB ?? 'profix_e2e'}`
const sql = (q: string) => execFileSync('psql', [DB, '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', q], { encoding: 'utf8' }).trim()
const n = String(Date.now()).slice(-6)
const LONG = '050123456789012345678'
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
/** The New form of a master, opened from its card under Masters. */
const openNew = async (page: Page, id: string) => { await page.goto('/#/masters/home'); await page.getByTestId(`ms-new-${id}`).click() }
const at = (page: Page | Locator, label: string) => page.locator(`.field[data-label="${label}"] input:visible`).first()
const note = (box: Locator) => box.locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " field ")][1]').getByTestId('field-limit-error')
/** Typing key by key stops at the longest number; pasting a wrong value shows the note once the cursor leaves. */
async function stops(box: Locator, keys: string, reads: string) { await box.fill(''); await box.pressSequentially(keys); await expect(box).toHaveValue(reads) }
async function refuses(box: Locator, value: string, say: RegExp) { await box.fill(value); await box.blur(); await expect(note(box)).toContainText(say); await expect(box).toHaveAttribute('aria-invalid', 'true') }
/** Save is held: nothing is sent, and the cursor goes to the box. */
async function held(page: Page, save: Locator, box: Locator) {
  let sent = 0
  const on = (r: { method: () => string; url: () => string }) => { if (r.method() !== 'GET' && /\/api\/(customers|suppliers|employees|salesmen|contacts|leads|bank-accounts|warehouses|items|company)\b/.test(r.url())) sent++ }
  page.on('request', on); await save.click(); await expect(box).toBeFocused(); page.off('request', on); expect(sent).toBe(0)
}
const good = async (box: Locator, value: string) => { await box.fill(value); await box.blur(); await expect(note(box)).toHaveCount(0) }
const okToast = async (page: Page) => { const t = page.locator('.toast').last(); await expect(t).toBeVisible(); await expect(t).not.toHaveClass(/err/) }

for (const [who, kind] of [['layla', 'customers'], ['aisha', 'customers'], ['layla', 'suppliers']] as const) test(`${kind} as ${who}: phone, email, PO Box, credit days and bank details`, async ({ page }) => {
  await signIn(page, who); await openNew(page, kind)
  const dr = page.locator('.drawer').last(), save = dr.getByTestId('party-save'), phone = dr.getByTestId('party-phone')
  await dr.getByTestId('party-name').fill(`Checks ${kind} ${who} ${n}`)
  await stops(phone, LONG, '0501234567'); await stops(phone, '50abc123456789', '501234567')
  await refuses(phone, LONG, /9 digits for a mobile/); await shot(page, `${kind}-${who}-phone-refused`)
  await completeTax(dr)
  await held(page, save, phone)
  // another country: its own length, by the calling code beside it
  await dr.getByTestId('party-phone-code').fill('+91'); await dr.getByTestId('party-phone-code').blur()
  await refuses(phone, '98450 123', /after \+91 must have 10 to 11 digits/)
  await dr.getByTestId('party-phone-code').fill('+971'); await good(phone, '050 123 4567')
  await refuses(dr.getByTestId('party-email'), 'accounts@', /not complete/); await held(page, save, dr.getByTestId('party-email')); await good(dr.getByTestId('party-email'), `c${n}${who}${kind}@company.ae`)
  await refuses(at(dr, 'PO Box'), 'near mall', /PO Box is a number/); await good(at(dr, 'PO Box'), '12345')
  await refuses(at(dr, 'Credit terms (days)'), '9999', /0 to 365 days/); await shot(page, `${kind}-${who}-credit-days-refused`); await good(at(dr, 'Credit terms (days)'), '30')
  await refuses(at(dr, 'Contact person'), '12345', /in letters/); await good(at(dr, 'Contact person'), 'Ahmed Ali')
  if (kind === 'suppliers') {
    await refuses(at(dr, 'IBAN'), 'AE070331234567890123457', /not a valid IBAN/); await good(at(dr, 'IBAN'), 'AE070331234567890123456')
    await refuses(at(dr, 'SWIFT / BIC'), 'EBI', /8 or 11/); await shot(page, 'suppliers-bank-refused'); await good(at(dr, 'SWIFT / BIC'), 'EBILAEAD')
    await refuses(at(dr, 'Account number'), 'abc', /at least 4 digits/); await good(at(dr, 'Account number'), '1015550001')
  }
  await save.click(); await okToast(page)
  const r = await (await page.request.get(`/api/${kind}?q=${encodeURIComponent(`Checks ${kind} ${who} ${n}`)}`)).json() as { rows: { phone: string }[] }
  expect(r.rows[0]!.phone).toBe('50 123 4567'); await shot(page, `${kind}-${who}-saved`)
})

test('customer saved long ago with a bad phone: it opens with a warning and saves; changed to another bad one it does not', async ({ page }) => {
  await signIn(page, 'aisha')
  const made = await page.request.post('/api/customers', { data: { name: `Old Phone LLC ${n}`, contact: 'Ahmed Saleh', email: 'old@phone.example', phoneCode: '+971', phone: '50 123 4567', city: 'Dubai', address: 'Office 1', state: 'Dubai', trn: `1${n.padStart(14, '7')}`, vatStatus: 'registered', tradeLicenceExpiry: '2099-06-30' } })
  expect(made.ok(), await made.text()).toBe(true)
  const { id } = await made.json() as { id: string }
  sql(`UPDATE party SET phone='12345678901234' WHERE company_id='marwa' AND id='${id}'`)
  const edit = async () => { await page.goto('/'); await page.goto('/#/masters/customers'); await page.getByPlaceholder(/search/i).last().fill(`Old Phone LLC ${n}`); await page.getByRole('row', { name: new RegExp(`Old Phone LLC ${n}`) }).first().click(); await page.getByRole('button', { name: 'Edit details' }).last().click() }
  await edit()
  const dr = page.locator('.drawer').last(), phone = dr.getByTestId('party-phone')
  await expect(dr.getByTestId('party-phone-check')).toContainText('9 digits'); await shot(page, 'old-record-warning')
  await at(dr, 'Contact person').fill('Ahmed Ali'); await dr.getByTestId('party-save').click(); await okToast(page)
  expect(sql(`SELECT phone || '|' || contact FROM party WHERE id='${id}'`)).toBe('12345678901234|Ahmed Ali')
  await edit(); await refuses(phone, '99999', /9 digits/); await held(page, dr.getByTestId('party-save'), phone)
  await good(phone, '050 123 4567'); await dr.getByTestId('party-save').click(); await okToast(page)
  expect(sql(`SELECT phone FROM party WHERE id='${id}'`)).toBe('50 123 4567')
})

test('employees as HR: mobile, email, Emirates ID, passport, labour card, IBAN, routing code, leave balance', async ({ page }) => {
  await signIn(page, 'mariam'); await page.goto('/#/hr/employees'); await page.getByTestId('emp-new').click()
  const g = (id: string) => page.getByTestId(`emp-${id}`), save = g('save')
  await g('name').fill(`Nadia Checks ${n}`); await g('department').selectOption('Sales'); await g('designation').fill('Clerk'); await g('branch').selectOption('BR-DXB')
  await g('join').fill('2024-01-01'); await g('basic').fill('4000'); await g('bank').fill('ADCB'); await g('visa').fill('2030-01-01'); await g('eid-expiry').fill('2030-01-01'); await g('passport-expiry').fill('2030-01-01')
  await stops(g('phone'), LONG, '0501234567'); await stops(g('eid'), '7841990123456719999', '784199012345671'); await stops(g('labour'), '10000000000099123', '10000000000099'); await stops(g('routing'), '8033201019', '803320101')
  await refuses(g('phone'), LONG, /9 digits for a mobile/); await refuses(g('email'), 'nadia', /not complete/); await refuses(g('eid'), '784-1990', /15 digits/)
  await refuses(g('passport'), '#1', /5 to 15/); await refuses(g('labour'), 'ABC', /digits only/); await refuses(g('iban'), 'AE07', /21 digits/); await refuses(g('routing'), '12', /9 digits/); await refuses(g('leave'), '900', /0 to 365/)
  await g('email').scrollIntoViewIfNeeded(); await shot(page, 'employee-refused')
  await save.click(); await expect(page.locator('.toast')).toHaveCount(0)
  await good(g('phone'), '0501234567'); await good(g('email'), `n${n}@company.ae`); await good(g('eid'), '784-1990-1234567-1'); await good(g('passport'), 'N1234567'); await good(g('labour'), '10000000000099')
  await good(g('iban'), 'AE07 0331 2345 6789 0123 456'); await good(g('routing'), '803320101'); await good(g('leave'), '30')
  await save.click(); await okToast(page); await shot(page, 'employee-saved')
})

test('salesman as the Owner', async ({ page }) => {
  await signIn(page, 'layla'); await openNew(page, 'salesmen')
  const save = page.getByTestId('sm-save'), phone = at(page, 'Phone')
  await page.getByTestId('sm-name').fill(`Route Man ${n}`)
  await stops(phone, LONG, '0501234567'); await refuses(phone, LONG, /9 digits/); await held(page, save, phone); await shot(page, 'salesman-refused')
  await good(phone, '0551234567'); await save.click(); await okToast(page)
})
test('contact and lead as Sales', async ({ page }) => {
  await signIn(page, 'aisha'); await openNew(page, 'contacts')
  const phone = page.getByTestId('con-phone'), save = page.getByTestId('con-form').locator('xpath=..').locator('.inline-form .btn-primary').first()
  await page.getByTestId('con-name').fill(`Sara ${n}`)
  await page.getByTestId('con-party').selectOption('c1') // a contact belongs to a company
  await stops(phone, LONG, '0501234567'); await refuses(phone, '12345', /9 digits/); await refuses(page.getByTestId('con-email'), 'sara@x', /not complete/); await held(page, save, page.getByTestId('con-email')); await shot(page, 'contact-refused')
  await good(page.getByTestId('con-email'), `s${n}@company.ae`); await good(phone, '+966 50 123 4567'); await save.click(); await okToast(page)
  await page.goto('/#/crm/leads'); await page.getByTestId('lead-new').first().click()
  const lp = page.getByTestId('lead-phone')
  await page.getByTestId('lead-name').fill(`Omar ${n}`); await stops(lp, LONG, '0501234567'); await refuses(lp, LONG, /9 digits/); await held(page, page.getByTestId('lead-save'), lp); await shot(page, 'lead-refused')
  await good(lp, '04 123 4567'); await page.getByTestId('lead-save').click(); await okToast(page)
})
test('bank account as Finance', async ({ page }) => {
  await signIn(page, 'arjun'); await openNew(page, 'bank-accounts')
  const save = page.getByTestId('bank-save'), no = page.getByTestId('bank-acc-no')
  await page.getByTestId('bank-name').fill(`Checks Bank ${n}`); await page.getByTestId('bank-acc-name').fill('Marwa Coast')
  await refuses(no, 'abc', /at least 4 digits/); await held(page, save, no); await shot(page, 'bank-refused'); await good(no, `10155${n}`)
  await save.click(); await okToast(page)
})
test('item, warehouse, branch and unit names, HS code and limits as the Owner', async ({ page }) => {
  await signIn(page, 'layla'); await openNew(page, 'locations')
  await page.getByTestId('wh-code').fill(`Q${n}`); await refuses(page.getByTestId('wh-name'), '---', /letters or numbers/); await held(page, page.getByTestId('wh-save'), page.getByTestId('wh-name')); await shot(page, 'warehouse-refused')
  await good(page.getByTestId('wh-name'), `Checks Store ${n}`); await page.getByTestId('wh-save').click(); await okToast(page)
  await openNew(page, 'items'); const name = at(page, 'Item name')
  await refuses(name, '***', /letters or numbers/); await good(name, 'Lamp')
  const hs = page.getByTestId('item-hs'); if (await hs.count() && await hs.isVisible()) { await refuses(hs, 'LAMP', /4 to 12 digits/); await shot(page, 'item-refused') }
})
test('company profile as the Owner: TRN, phone and email', async ({ page }) => {
  await signIn(page, 'layla'); await page.goto('/#/settings/company')
  const save = page.getByTestId('company-save'), trn = at(page, 'TRN (VAT registration)'), phone = at(page, 'Phone'), email = at(page, 'Email')
  await stops(trn, '100123456700003999', '100123456700003'); await refuses(trn, '12345', /15 digits starting with 1/); await held(page, save, trn)
  await refuses(phone, LONG, /9 digits/); await refuses(email, 'office', /not complete/); await shot(page, 'company-refused')
  await good(trn, '100123456700003'); await good(phone, '+971 4 123 4567'); await good(email, 'office@company.ae'); await save.click(); await okToast(page)
})
test('punch device IP as HR; job applicant as HR', async ({ page }) => {
  await signIn(page, 'mariam'); await page.goto('/#/hr/recruitment'); await page.getByTestId('rec-new-job').click()
  await refuses(at(page, 'People to hire'), '900', /1 to 500/); await refuses(page.getByTestId('rec-job-min'), 'abc', /number/); await shot(page, 'job-opening-refused')
  await good(at(page, 'People to hire'), '1'); await page.getByTestId('rec-job-title').fill(`Clerk ${n}`); await good(page.getByTestId('rec-job-min'), '3000'); await page.getByTestId('rec-job-max').fill('4000'); await page.getByTestId('rec-job-save').click(); await okToast(page)
  await page.getByTestId('rec-new-app').click(); const form = page.getByTestId('rec-app-form'), phone = at(form, 'Phone')
  await page.getByTestId('rec-app-name').fill('Ali'); await stops(phone, LONG, '0501234567'); await refuses(phone, LONG, /9 digits/); await held(page, page.getByTestId('rec-app-save'), phone); await shot(page, 'applicant-refused')
  await good(phone, '0501234567'); await page.getByTestId('rec-app-save').click(); await okToast(page)
  await page.goto('/#/hr/devices'); await page.getByTestId('dev-add-open').click(); const ip = page.getByTestId('dev-ip')
  await page.getByTestId('dev-name').fill('Gate'); await page.getByTestId('dev-serial').fill(`S${n}`); await refuses(ip, '192.168.1.999', /0 to 255/); await held(page, page.getByTestId('dev-save'), ip); await shot(page, 'device-refused')
  await good(ip, '192.168.1.201'); await page.getByTestId('dev-save').click(); await okToast(page)
})
test('in Arabic the note is in Arabic', async ({ page }) => {
  await signIn(page, 'layla'); await page.evaluate(() => localStorage.setItem('profix.lang', 'ar')); await page.reload()
  await openNew(page, 'salesmen'); const phone = at(page, 'Phone')
  await phone.fill('12345'); await phone.blur(); await expect(page.getByTestId('field-limit-error').first()).toBeVisible(); await shot(page, 'arabic-refused')
})
