import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* 26 Dec (owner): tax details are required of companies only. A person on the customer and supplier forms, in the full
   form and in "+ New" on a document, is saved without a TRN, trade licence or free zone number, whatever the VAT status.
   As owner and sales, the roles that add them. Screenshots to SHOTS_DIR. */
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
const dr = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const n = String(Date.now()).slice(-6)
const field = (page: Page, id: string) => dr(page).locator('.field').filter({ has: page.getByTestId(id) })
const person = async (page: Page, last: string) => {
  await dr(page).getByTestId('party-type-individual').click()
  await dr(page).getByTestId('party-title').selectOption('Mr')
  await dr(page).getByTestId('party-first-name').fill('Omar'); await dr(page).getByTestId('party-last-name').fill(last)
  await dr(page).getByTestId('party-phone').fill('0501234567'); await dr(page).getByTestId('party-city').selectOption('Dubai')
}
test.use({ actionTimeout: 15_000 })
test.beforeEach(() => forgetBranches())

for (const [who, list, button, kind] of [['layla', 'customers', 'New customer', 'customer'], ['aisha', 'customers', 'New customer', 'customer'], ['layla', 'suppliers', 'New supplier', 'supplier']] as const)
  test(`${who}: a person is saved as a ${kind} with no tax details, even on VAT registered; a company is still asked for them`, async ({ page }) => {
    await signIn(page, who)
    await page.goto(`/#/masters/${list}`)
    await page.getByRole('button', { name: button }).first().click()
    await expect(field(page, 'party-trn').locator('.req, .required, [aria-label="required"]').or(field(page, 'party-trn').getByText('*')).first()).toBeVisible()
    await dr(page).getByTestId('party-save').click()
    await expect(toast(page)).toContainText('TRN')
    await person(page, `${kind} ${who} ${n}`)
    await expect(dr(page).getByTestId('party-trn')).toHaveCount(0)
    await expect(dr(page).getByTestId('party-req-note')).toContainText('An individual needs no tax details')
    await dr(page).getByTestId('party-vat-status').selectOption('registered')
    await expect(field(page, 'party-trn')).not.toContainText('*')
    if (kind === 'customer') { await dr(page).getByTestId('party-email').fill('omar@home.example'); await dr(page).getByTestId('party-address').fill('Villa 3, Al Barsha') }
    await expect(dr(page).getByTestId('party-jump-tax')).not.toContainText('missing'); await expect(dr(page).getByTestId('party-jump-tax')).not.toHaveAttribute('data-invalid')
    await expect(dr(page).locator('.field-invalid')).toHaveCount(0); await expect(dr(page).locator('.field-error-msg')).toHaveCount(0)
    await dr(page).getByTestId('party-vat-status').scrollIntoViewIfNeeded()
    await shot(page, `it-1-${kind}-${who}-tax-optional`)
    await dr(page).getByTestId('party-save').click()
    await expect(toast(page)).toContainText(`Mr Omar ${kind} ${who} ${n}`)
    await expect(toast(page)).not.toHaveClass(/err/)
  })

test('aisha: "+ New" on a sales order takes a person, in the short form too; the order keeps what was typed and picks them', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await page.getByTestId('so-customer').selectOption('__new__')
  await dr(page).getByTestId('quick-less').click()
  await person(page, `Popup ${n}`)
  await expect(dr(page).getByTestId('party-trn')).toHaveCount(0); await expect(dr(page).getByTestId('party-trade-licence')).toHaveCount(0)
  await dr(page).getByTestId('party-save').click()
  await expect(toast(page)).toContainText('Fill in the required fields: Email, Address line 1.')
  await shot(page, 'it-2-popup-person')
  await dr(page).getByTestId('party-email').fill('omar@home.example'); await dr(page).getByTestId('party-address').fill('Villa 3, Al Barsha')
  await dr(page).getByTestId('party-save').click()
  await expect(page.getByTestId('so-customer').locator('option:checked')).toContainText(`Mr Omar Popup ${n}`)
  await shot(page, 'it-3-popup-person-picked')
})

test('layla: a saved company turned into a person asks for no tax details, and asks again when turned back; their quotation goes out', async ({ page }) => {
  await signIn(page, 'layla')
  const r = await page.request.post('/api/customers', { data: { name: `Turned ${n}`, phone: '0501234567', city: 'Dubai', email: 'turned@home.example', address: 'Villa 9' } })
  const c = await r.json()
  const q = await (await page.request.post('/api/quotations', { data: { customerId: c.id, branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', date: new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10), validDays: 30, lines: [{ sku: 'LED-12', qty: '2', unitPrice: '40' }] } })).json()
  await page.goto('/#/masters/customers'); await page.reload()
  await page.getByRole('row', { name: new RegExp(`Turned ${n}`) }).first().click()
  await dr(page).getByRole('button', { name: /^Edit/ }).first().click()
  await expect(dr(page).getByTestId('party-old-gaps')).toContainText('TRN')
  await dr(page).getByTestId('party-type-individual').click()
  await expect(dr(page).getByTestId('party-old-gaps')).not.toContainText('TRN')
  await dr(page).getByTestId('party-type-company').click()
  await expect(dr(page).getByTestId('party-old-gaps')).toContainText('TRN')
  await person(page, `Turned ${n}`)
  await shot(page, 'it-4-company-turned-person')
  await dr(page).getByTestId('party-save').click()
  await expect(toast(page)).not.toHaveClass(/err/)
  const now = await (await page.request.get(`/api/customers/${c.id}`)).json()
  expect(now).toMatchObject({ partyType: 'individual', vatStatus: 'unregistered' }); expect(now.trn || '').toBe('')
  await page.goto('/#/sales/quotations'); await page.reload()
  await page.getByRole('row', { name: new RegExp(q.docNo) }).first().locator('td').first().click()
  await page.getByTestId('quote-print').click()
  await expect(page.getByTestId('doc-view')).toContainText('Mr Omar')
  await expect(page.getByTestId('doc-missing')).toHaveCount(0)
  await expect(page.getByTestId('doc-pdf')).toBeEnabled()
  await shot(page, 'it-5-quotation-to-person')
})
