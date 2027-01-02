import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* BR-108 point 6 (20 Dec): Settings › Email Sending › Message templates. The Owner writes the company's own subject and
   message for tax invoices, with fields from the document; the preview fills them with sample values. Finance's Email
   popup on an invoice then starts with that wording, filled from the invoice. Finance cannot open or
   change them. Back to standard restores PROfixs' wording. Screenshots to SHOTS_DIR. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())

test('owner writes the tax invoice template with fields; the preview fills them; an unknown field is refused', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/settings/email')
  const box = page.getByTestId('mail-templates')
  await expect(box).toBeVisible()
  await page.getByTestId('mt-kind-invoice').click()
  await expect(page.getByTestId('mt-state')).toContainText('Standard wording')
  await expect(page.getByTestId('mt-subject')).toHaveValue('Tax invoice {docNo}')
  await page.getByTestId('mt-subject').fill('Invoice {docNo} from {company}')
  await page.getByTestId('mt-body').fill('Dear {nickname},\n\n')
  await page.getByTestId('mt-save').click()
  await expect(page.getByTestId('mt-msg')).toContainText('Unknown field {nickname}')
  await page.getByTestId('mt-body').fill(''); await page.keyboard.type('Hello {contact},\n\nOur invoice {docNo} of {date} for {amount} is due on ') // typed, as a person does, so the cursor is at the end
  await page.getByTestId('mt-field-dueDate').click()
  await expect(page.getByTestId('mt-preview')).toContainText('Hello Rashid Al Amiri')
  await expect(page.getByTestId('mt-preview')).toContainText('is due on 20 Jan 2027')
  await shot(page, 'mt-01-owner-invoice-template')
  await page.getByTestId('mt-save').click()
  await expect(page.getByTestId('mt-msg')).toContainText('Saved')
  await expect(page.getByTestId('mt-state')).toContainText('Your own wording')
})

test('finance: the invoice Email popup starts with the template, filled from the invoice; no access to change templates', async ({ page }) => {
  await signIn(page, 'layla')
  const inv = await post(page, '/sales-invoices', { customerId: 'c1', wh: 'WH-DXB-MAIN', deliver: true, riskReason: 'Regular customer', lines: [{ sku: 'LED-12', qty: 1 }] })
  await signIn(page, 'arjun')
  await page.goto('/#/sales/invoices')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' })
  const f = page.getByPlaceholder(/Filter this list/).first()
  if (await f.isVisible().catch(() => false)) await f.fill(inv.docNo)
  await page.getByRole('row', { name: new RegExp(inv.docNo) }).first().click()
  await page.locator('.drawer').last().getByTestId('inv-email').click()
  await expect(page.getByTestId('email-subject')).toHaveValue(new RegExp(`^Invoice ${inv.docNo} from `))
  await expect(page.getByTestId('email-body')).toHaveText(new RegExp(`^Hello .+,\\s+Our invoice ${inv.docNo} of .+ for AED.+ is due on .+`), { useInnerText: true })
  await expect(page.getByTestId('email-from-template')).toBeVisible()
  await shot(page, 'mt-02-finance-invoice-email-from-template')
  await page.keyboard.press('Escape')
  await page.goto('/#/settings/email')
  // the email settings and their templates are an administrator's: Finance sees neither
  await expect(page.getByTestId('mt-save')).toHaveCount(0)
  expect((await page.request.put('/api/settings/mail/templates/invoice', { data: { subject: 'x', body: 'y' } })).status()).toBe(403)
})

test('owner: Back to standard; the popup uses the standard wording again', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/settings/email')
  await page.getByTestId('mt-kind-invoice').click()
  await page.getByTestId('mt-reset').click()
  await expect(page.getByTestId('mt-msg')).toContainText('Back to the standard wording')
  await expect(page.getByTestId('mt-subject')).toHaveValue('Tax invoice {docNo}')
  expect(await (await page.request.get('/api/mail/templates')).json()).toEqual([])
})
