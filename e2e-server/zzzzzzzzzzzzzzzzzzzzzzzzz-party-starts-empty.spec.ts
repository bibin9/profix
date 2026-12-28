import { test, expect, type Page, type Locator } from '@playwright/test'

/* UAT 21 Dec: "it should not select anything for suppliers or customers". On every new sales and purchase document the
   customer or supplier box starts on "Choose…", never on the first name; the request for quotation starts with no
   supplier ticked; and Save names the missing customer or supplier instead of saving one the user did not pick.
   Each role opens the screens it may use. Screenshots go to SHOTS_DIR when set. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 30_000 })
}
const closeAll = async (page: Page) => { for (let k = 0; k < 5 && await page.locator('.drawer').count(); k++) await page.keyboard.press('Escape') }
/** opens the list, clicks its New button; false when the role has no such button there */
const openNew = async (page: Page, hash: string, button: (p: Page) => Locator, inline = false) => {
  await closeAll(page)
  await page.goto(hash)
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 30_000 })
  const b = button(page).first()
  // isVisible does not wait, so a slow page looked like a role without the button
  if (!await b.waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false)) return false
  await b.click()
  // a goods receipt starts by picking the order it is for, or none
  if (await page.getByTestId('pick-without-btn').waitFor({ state: 'visible', timeout: 1500 }).then(() => true, () => false)) await page.getByTestId('pick-without-btn').click()
  // the request for quotation form opens on its own page, not in a panel
  if (!inline) await expect(page.locator('.drawer').last()).toBeVisible()
  return true
}
const empty = async (page: Page, testid: string) => {
  const s = page.getByTestId(testid)
  await expect(s).toBeVisible()
  await expect(s).toHaveValue('')
  // a purchase bill's order box says so when no order is waiting for a bill
  await expect(s.locator('option:checked')).toHaveText(/Choose|No unbilled receipts/)
}
type Screen = { name: string; hash: string; button: (p: Page) => Locator; box: string; before?: (p: Page) => Promise<void>; inline?: boolean }
const tid = (id: string) => (p: Page) => p.getByTestId(id)
const SCREENS: Screen[] = [
  { name: 'enquiry', hash: '/#/sales/enquiries', button: p => p.getByRole('button', { name: /New enquiry/ }), box: 'enq-customer' },
  { name: 'quotation', hash: '/#/sales/quotations', button: tid('quote-new'), box: 'qn-customer' },
  { name: 'sales-order', hash: '/#/sales/orders', button: p => p.getByRole('button', { name: 'New sales order' }), box: 'so-customer' },
  { name: 'delivery-note', hash: '/#/sales/orders', button: tid('dn-new'), box: 'dn-customer' },
  { name: 'sales-invoice', hash: '/#/sales/invoices', button: tid('inv-new'), box: 'so-customer' },
  { name: 'customer-receipt', hash: '/#/finance/receipts', button: tid('rcpt-new'), box: 'rcpt-customer' },
  { name: 'purchase-order', hash: '/#/procurement/orders', button: p => p.getByRole('button', { name: /New purchase order/ }), box: 'po-supplier' },
  { name: 'goods-receipt', hash: '/#/procurement/receipts', button: tid('grn-new'), box: 'grn-supplier' },
  { name: 'bill-from-order', hash: '/#/finance/bills', button: tid('bill-new'), box: 'bill-po', before: async p => { const t = p.getByRole('tab', { name: 'Match a purchase order' }); if (await t.count()) await t.click() } },
  { name: 'bill-expense', hash: '/#/finance/bills', button: tid('bill-new'), box: 'bill-supplier', before: async p => { await p.getByRole('tab', { name: 'Expense (no PO)' }).click() } },
  { name: 'bill-items', hash: '/#/finance/bills', button: tid('bill-new'), box: 'bill-items-supplier', before: async p => { await p.getByTestId('bill-mode-items').click() } },
  { name: 'pay-supplier', hash: '/#/finance/supplier-payments', button: tid('pay-new'), box: 'pay-supplier' },
  { name: 'landed-cost', hash: '/#/procurement/landed-costs', button: tid('lcv-new'), box: 'lcv-supplier' },
  { name: 'cheque-received', hash: '/#/finance/cheques', button: tid('pdc-new-in'), box: 'pdc-party' },
  { name: 'customer-advance', hash: '/#/finance/customer-advances', button: tid('cadv-new'), box: 'cadv-customer', inline: true },
  { name: 'supplier-advance', hash: '/#/procurement/advances', button: tid('adv-new'), box: 'adv-supplier', inline: true },
]

for (const who of [{ u: 'layla', role: 'owner' }, { u: 'aisha', role: 'sales' }, { u: 'arjun', role: 'finance' }, { u: 'yousuf', role: 'warehouse' }]) {
  test(`${who.role}: every new sales and purchase document starts with no customer or supplier chosen`, async ({ page }) => {
    test.setTimeout(240_000)
    await signIn(page, who.u)
    const seen: string[] = []
    for (const s of SCREENS) {
      if (!await openNew(page, s.hash, s.button, s.inline)) continue
      if (s.before) await s.before(page)
      if (!await page.getByTestId(s.box).waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false)) continue
      await empty(page, s.box)
      seen.push(s.name)
      await shot(page, `pe-${who.role}-${s.name}`)
    }
    // the request for quotation: no supplier ticked; Save waits for two
    if (await openNew(page, '/#/procurement/rfqs', tid('rfq-new'), true)) {
      await expect(page.getByTestId('rfq-sups').locator('input:checked')).toHaveCount(0)
      await expect(page.getByTestId('rfq-sups-hint')).toBeVisible()
      await expect(page.getByTestId('rfq-save')).toBeDisabled()
      seen.push('rfq')
      await shot(page, `pe-${who.role}-rfq`)
    }
    console.log(`${who.role}: ${seen.join(', ')}`)
    if (who.role === 'owner') expect(seen.length).toBe(SCREENS.length + 1)
    else expect(seen.length).toBeGreaterThan(0)
  })
}

test('owner: Save without a supplier or customer names what is missing and saves nothing', async ({ page }) => {
  await signIn(page, 'layla')
  const before = (await (await page.request.get('/api/purchase-bills')).json() as unknown[]).length
  await openNew(page, '/#/finance/bills', tid('bill-new'))
  await page.getByRole('tab', { name: 'Expense (no PO)' }).click()
  await page.getByTestId('bill-save').click()
  await expect(page.locator('.toast').last()).toContainText('Supplier')
  await shot(page, 'pe-owner-bill-save-names-supplier')
  expect((await (await page.request.get('/api/purchase-bills')).json() as unknown[]).length).toBe(before)
  await openNew(page, '/#/procurement/orders', p => p.getByRole('button', { name: /New purchase order/ }))
  await expect(page.getByTestId('po-issue')).toBeVisible()
  // UAT 28 Dec: the order's Save waits, like the sales order's, and the reason beside it names the supplier
  await expect(page.getByTestId('po-issue')).toBeDisabled()
  await expect(page.getByTestId('save-missing')).toContainText(/supplier/i)
  await shot(page, 'pe-owner-po-save-names-supplier')
})
