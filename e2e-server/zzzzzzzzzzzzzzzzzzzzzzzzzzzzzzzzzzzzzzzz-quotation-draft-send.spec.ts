import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'

/* BRD 20 Dec, stage 1 on the quotation (BR-104, BR-105, BR-107, BR-108): one Save (always a draft), Submit, Edit, then Sent only when it
   goes out (Email, WhatsApp or Mark as sent). Each button shows only when it is the next valid step. Every check reads the
   server back. Screenshots go to SHOTS_DIR when it is set. */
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
const closeAll = async (page: Page) => { for (let k = 0; k < 5 && await page.locator('.drawer').count(); k++) await page.keyboard.press('Escape') }
// the sign-in page shows before the server has heard of the sign-out: opening the app in between would still be the old user
const signOut = async (page: Page) => { await closeAll(page); const heard = page.waitForResponse('**/api/auth/logout'); await page.getByTestId('user-menu').click(); await page.getByTestId('sign-out-top').click(); await expect(page.getByTestId('server-login')).toBeVisible(); await heard }
type Q = { id: string; docNo: string; status: string; version: number; sentVia: string | null; sentTo: string | null; lines: { sku: string; qty: string }[] }
const apiQ = async (page: Page, no: string) => { const id = ((await (await page.request.get('/api/quotations')).json()) as Q[]).find(q => q.docNo === no)!.id; return (await (await page.request.get(`/api/quotations/${id}`)).json()) as Q }
const drawer = (page: Page) => page.locator('.drawer').last()
const noOf = async (page: Page) => (await drawer(page).locator('h2').innerText()).split(/\s/)[0]!
/** the buttons a quotation shows: exactly these and no other step */
const STEPS = ['quote-submit', 'quote-edit', 'quote-email', 'quote-wa', 'quote-mark-sent', 'quote-accept', 'quote-decline', 'quote-send']
const shows = async (page: Page, want: string[]) => { for (const s of STEPS) await expect(page.getByTestId(s), s).toHaveCount(want.includes(s) ? 1 : 0) }

test('sales: Save (a draft), Edit, Submit, Email (Sent), Edit again (Ready to send), Mark as sent, Make sales order: each button only at its step', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' })
  await page.goto('/#/sales/quotations')
  await page.getByTestId('quote-new').click()
  await expect(page.getByTestId('qn-save')).toBeVisible()
  await page.getByTestId('qn-customer').selectOption({ label: 'Blue Dhow Hospitality Group' })
  await addItem(page, 'LED-12')
  await page.getByTestId('qty-LED-12').fill('4')
  await shot(page, 'qds-01-new-with-one-save')
  await page.getByTestId('qn-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Quotation QT-\S+ saved as a draft/)
  const no = await noOf(page)
  await expect(drawer(page)).toContainText('Draft')
  // a draft: Edit and Submit only; nothing goes to the customer yet
  await shows(page, ['quote-submit', 'quote-edit'])
  expect((await apiQ(page, no)).status).toBe('draft')
  await shot(page, 'qds-02-draft-edit-submit-only')

  // Edit opens the same form; Cancel goes back to the quotation unchanged
  await page.getByTestId('quote-edit').click()
  await expect(page.getByTestId('master-cancel')).toBeVisible()
  await page.getByTestId('master-cancel').click()
  await expect(page.getByTestId('qn-save-changes')).toHaveCount(0)
  await expect(drawer(page).locator('h2')).toContainText(no)
  await shows(page, ['quote-submit', 'quote-edit'])
  // Edit the draft: the same form, the customer fixed, nothing typed lost; it stays a draft
  await page.getByTestId('quote-edit').click()
  await expect(page.getByTestId('qn-save-changes')).toBeVisible()
  await expect(page.getByTestId('qn-customer')).toBeDisabled()
  await expect(page.getByTestId('qty-LED-12')).toHaveValue('4')
  await addItem(page, 'MCB-32')
  await page.getByTestId('qty-MCB-32').fill('3')
  await shot(page, 'qds-03-edit-draft-form')
  await page.getByTestId('qn-save-changes').click()
  await expect(page.locator('.toast').last()).toContainText(`${no} changed. It is still a draft.`)
  let q = await apiQ(page, no)
  expect(q.status).toBe('draft'); expect(q.lines.map(l => l.sku).sort()).toEqual(['LED-12', 'MCB-32'])

  // Submit: Ready to send; Email, WhatsApp and Mark as sent appear, Submit goes
  await page.getByTestId('quote-submit').click()
  await expect(page.locator('.toast').last()).toContainText(`${no} submitted`)
  await expect(drawer(page)).toContainText('Ready to send')
  await shows(page, ['quote-edit', 'quote-email', 'quote-wa', 'quote-mark-sent', 'quote-accept', 'quote-decline'])
  expect((await apiQ(page, no)).status).toBe('ready')
  await shot(page, 'qds-04-ready-to-send')

  // Email with the PDF: the popup keeps the quotation open; once handed over the quotation is Sent
  await page.getByTestId('quote-email').click()
  await expect(page.getByTestId('email-modal')).toBeVisible()
  await expect(page.getByTestId('email-subject')).toHaveValue(`Quotation ${no}`)
  await expect(page.getByTestId('email-attach')).toContainText(`${no} - Blue Dhow Hospitality Group.pdf`)
  await page.getByTestId('email-to').fill('not-an-address')
  await expect(page.getByTestId('email-send')).toBeDisabled()
  await page.getByTestId('email-to').fill('buyer@bluedhow.example')
  await expect(page.getByTestId('email-pdf-view')).toBeVisible({ timeout: 30_000 })
  await shot(page, 'qds-05-email-popup')
  const dl = page.waitForEvent('download')
  await page.getByTestId('email-send').click()
  expect((await dl).suggestedFilename()).toBe(`${no} - Blue Dhow Hospitality Group.pdf`)
  await expect(page.getByTestId('email-sent')).toBeVisible()
  await shot(page, 'qds-06-email-handed-over')
  await page.getByTestId('email-done').click()
  await expect(drawer(page).locator('h2')).toContainText('Sent')
  await expect(page.getByTestId('quote-sent-on')).toContainText('buyer@bluedhow.example')
  q = await apiQ(page, no)
  expect(q.status).toBe('sent'); expect(q.sentVia).toBe('email'); expect(q.sentTo).toBe('buyer@bluedhow.example')
  // Sent: no Submit, no Mark as sent
  await shows(page, ['quote-edit', 'quote-email', 'quote-wa', 'quote-accept', 'quote-decline'])
  await shot(page, 'qds-07-sent')

  // Edit a sent quotation: it is Ready to send again
  await page.getByTestId('quote-edit').click()
  await page.getByTestId('qty-LED-12').fill('6')
  await page.getByTestId('qn-save-changes').click()
  await expect(page.locator('.toast').last()).toContainText(`${no} changed. Send it to the customer again.`)
  await expect(drawer(page)).toContainText('Ready to send')
  expect((await apiQ(page, no)).status).toBe('ready')

  // Mark as sent by hand
  await page.getByTestId('quote-sent-via').selectOption('hand')
  await page.getByTestId('quote-mark-sent').click()
  await expect(page.locator('.toast').last()).toContainText(`${no} marked as sent`)
  await expect(page.getByTestId('quote-mark-sent')).toHaveCount(0)
  q = await apiQ(page, no)
  expect(q.status).toBe('sent'); expect(q.sentVia).toBe('hand')
  await shot(page, 'qds-08-marked-sent-by-hand')

  // the list has a Ready to send tab
  await closeAll(page)
  await page.goto('/#/sales/quotations')
  await expect(page.getByRole('tab', { name: 'Ready to send' })).toBeVisible()
  await page.getByRole('tab', { name: 'Sent', exact: true }).click()
  await page.getByRole('row', { name: new RegExp(no) }).first().click()
  // history: Created, Changed, Submitted, Sent to customer
  await expect(drawer(page)).toContainText(no)
  const det = drawer(page).getByTestId('record-details').last()
  if ((await det.getAttribute('open')) === null) await det.getByTestId('record-details-toggle').click()
  await expect(drawer(page)).toContainText('Submitted')
  await expect(drawer(page)).toContainText('Sent to customer')
  await shot(page, 'qds-09-history')

  // Make sales order from the sent quotation
  await page.getByTestId('quote-accept').click()
  // 21 Dec: accepting first asks which lines the customer took; every line starts accepted
  await page.getByTestId('qa-continue').click()
  await page.getByTestId('so-save').click()
  await expect(page.locator('.toast').last()).toContainText(new RegExp(`${no} accepted`))
  expect((await apiQ(page, no)).status).toBe('accepted')
})

test('Save makes a draft (there is no separate Save draft button); Submit gives Ready to send; Customer declined ends it', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' })
  await page.goto('/#/sales/quotations')
  await page.getByTestId('quote-new').click()
  await page.getByTestId('qn-customer').selectOption({ label: 'Blue Dhow Hospitality Group' })
  await addItem(page, 'LED-12')
  await page.getByTestId('qty-LED-12').fill('2')
  await expect(page.getByTestId('qn-save')).toHaveText('Save')
  await expect(page.getByTestId('qn-save-draft')).toHaveCount(0)
  await page.getByTestId('qn-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Quotation QT-\S+ saved as a draft/)
  const no = await noOf(page)
  expect((await apiQ(page, no)).status).toBe('draft')
  await shows(page, ['quote-submit', 'quote-edit'])
  await page.getByTestId('quote-submit').click()
  await expect(drawer(page)).toContainText('Ready to send')
  await page.getByTestId('quote-decline').click()
  await expect(page.locator('.toast').last()).toContainText(`${no} marked as declined`)
  expect((await apiQ(page, no)).status).toBe('lost')
  await shows(page, [])
  await shot(page, 'qds-10-declined-no-steps')
})

for (const who of [{ u: 'layla', role: 'Owner', all: true }, { u: 'arjun', role: 'Finance', all: false }, { u: 'yousuf', role: 'Warehouse', all: false }, { u: 'mariam', role: 'HR', all: false }]) {
  test(`${who.role}: the quotation steps show only where the role may take them`, async ({ page }) => {
    // a draft and a ready one, made by the sales role through the API
    const api = await page.request
    await api.post('/api/auth/login', { data: { email: 'aisha@marwacoast.example', password: PW } })
    const d = await (await api.post('/api/quotations', { data: { customerId: 'c1', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }], draft: true } })).json() as Q
    await api.post('/api/auth/logout', { data: {} }).catch(() => {})
    await page.context().clearCookies()
    await signIn(page, who.u)
    await page.goto('/#/sales/quotations')
    if (who.u === 'mariam' || who.u === 'yousuf') {
      await expect(page.getByTestId('quote-new')).toHaveCount(0)
      const r = await page.request.post(`/api/quotations/${d.id}/submit`, { data: {} })
      expect([403, 404]).toContain(r.status())
      await shot(page, `qds-role-${who.role.toLowerCase()}`)
      return
    }
    // the quotation is Dubai's; an earlier spec may have left this person's remembered branch elsewhere
    await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' })
    await page.getByRole('tab', { name: 'Draft', exact: true }).click()
    await page.getByRole('row', { name: new RegExp(d.docNo) }).first().click()
    await expect(drawer(page)).toContainText(d.docNo)
    if (who.all) await shows(page, ['quote-submit', 'quote-edit'])
    else await shows(page, [])
    await shot(page, `qds-role-${who.role.toLowerCase()}`)
    if (who.all) {
      await page.getByTestId('quote-submit').click()
      await expect(drawer(page)).toContainText('Ready to send')
      await shows(page, ['quote-edit', 'quote-email', 'quote-wa', 'quote-mark-sent', 'quote-accept', 'quote-decline'])
    }
    await signOut(page)
  })
}
