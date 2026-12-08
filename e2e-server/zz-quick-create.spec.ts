import { test, expect, type Page } from '@playwright/test'

/* "+ New …" from a transaction screen (8 Dec: "new item not coming properly from invoice screen and PO screen, better
   mandatory fields come in a popup"). Each one opens a popup with only the required fields, over the document, which
   stays in view; once saved the new record is picked on the document straight away. More details opens the full form,
   still as a popup. Each role sees "+ New …" only for what it may create. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible()
}
const closeAll = async (page: Page) => { for (let k = 0; k < 6 && await page.locator('.drawer').count(); k++) { await page.keyboard.press('Escape'); const d = page.getByRole('button', { name: /^Discard/ }); if (await d.count()) await d.first().click() } }
const signOut = async (page: Page) => { await closeAll(page); await page.getByTestId('user-menu').click(); await page.getByTestId('sign-out-top').click(); await expect(page.getByTestId('server-login')).toBeVisible() }
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const popup = (page: Page) => page.locator('.drawer.drawer-quick').last()
const NEW = '__new__'
/** the popup is open over the document, which is still shown underneath */
const popupOver = async (page: Page, title: string, docTitle: string, fields: string[]) => {
  await expect(popup(page).locator('h2')).toHaveText(title)
  await expect(page.locator('[data-under]').first()).toBeVisible()
  await expect(page.locator('[data-under] .drawer h2').first()).toHaveText(docTitle)
  // only the required fields, each marked required
  await expect(popup(page).locator('.drawer-body .field')).toHaveCount(fields.length)
  for (const f of fields) await expect(popup(page).locator('.drawer-body .field', { hasText: f }).first()).toBeVisible()
}
const uniq = () => String(Date.now()).slice(-6)

test('invoice: new customer, item and warehouse in popups with only the required fields, each picked straight back on the invoice', async ({ page }) => {
  const n = uniq()
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  // customer
  await page.getByTestId('so-customer').selectOption(NEW)
  await popupOver(page, 'New customer', 'New sales invoice', ['Company name', 'Phone', 'City / emirate'])
  await expect(popup(page).getByTestId('quick-hint')).toBeVisible()
  await shot(page, 'qc-01-invoice-new-customer-popup')
  await popup(page).locator('.field', { hasText: 'Company name' }).locator('input').fill(`Quick Customer ${n}`)
  await popup(page).getByTestId('party-phone').fill('+971 4 555 0101')
  await popup(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.locator('.toast').last()).toContainText('New customer created')
  await expect(page.locator('.drawer-quick')).toHaveCount(0)
  await expect(page.getByTestId('so-customer').locator('option:checked')).toContainText(`Quick Customer ${n}`)
  // warehouse
  await page.getByTestId('so-wh').selectOption(NEW)
  await popupOver(page, 'New warehouse', 'New sales invoice', ['Branch', 'Warehouse code', 'Warehouse name'])
  await popup(page).getByTestId('wh-code').fill(`QW${n}`)
  await popup(page).getByTestId('wh-name').fill(`Quick Store ${n}`)
  await popup(page).getByTestId('wh-save').click()
  await expect(page.locator('.toast').last()).toContainText(`Warehouse Quick Store ${n} created`)
  await expect(page.getByTestId('so-wh').locator('option:checked')).toHaveText(new RegExp(`Quick Store ${n}`))
  await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN')
  // item
  await page.getByTestId('line-add-item').selectOption(NEW)
  await popupOver(page, 'New item', 'New sales invoice', ['SKU', 'Stock unit', 'Item name', 'Stock category'])
  await shot(page, 'qc-02-invoice-new-item-popup')
  await popup(page).getByPlaceholder('e.g. LED-24').fill(`QI-${n}`)
  await popup(page).locator('.field', { hasText: 'Item name' }).locator('input').fill(`Quick Item ${n}`)
  await popup(page).getByTestId('item-category').selectOption({ label: 'Accessories' })
  await popup(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.locator('.toast').last()).toContainText(`Item QI-${n} created`)
  await expect(page.locator('.drawer-quick')).toHaveCount(0)
  await expect(page.getByTestId(`qty-QI-${n}`)).toHaveValue('1')
  await shot(page, 'qc-03-invoice-item-on-line')
  const it = await apiGet<{ name: string; category: string }>(page, `/items/QI-${n}`)
  expect(it.name).toBe(`Quick Item ${n}`)
  // the invoice keeps everything typed before the popups
  await expect(page.getByTestId('so-customer').locator('option:checked')).toContainText(`Quick Customer ${n}`)
  await closeAll(page)
})

test('purchase order: new supplier and new item as popups, picked on the PO; More details opens the full form as a bigger popup and still picks it', async ({ page }) => {
  const n = uniq()
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  await page.getByTestId('po-supplier').selectOption(NEW)
  await popupOver(page, 'New supplier', 'New purchase order', ['Company name', 'Phone', 'City / emirate'])
  await shot(page, 'qc-04-po-new-supplier-popup')
  await popup(page).locator('.field', { hasText: 'Company name' }).locator('input').fill(`Quick Supplier ${n}`)
  await popup(page).getByTestId('party-phone').fill('+971 6 555 0102')
  await popup(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.locator('.toast').last()).toContainText('New supplier created')
  await expect(page.getByTestId('po-supplier').locator('option:checked')).toHaveText(`Quick Supplier ${n}`)
  // an item with all its details: More details keeps what was typed and is still a popup over the PO
  await page.getByTestId('line-add-item').selectOption(NEW)
  await popup(page).getByPlaceholder('e.g. LED-24').fill(`QP-${n}`)
  await popup(page).locator('.field', { hasText: 'Item name' }).locator('input').fill(`Quick Bought Item ${n}`)
  await popup(page).getByTestId('quick-more').click()
  await expect(page.locator('.drawer.drawer-quick-big')).toBeVisible()
  await expect(page.locator('[data-under] .drawer h2').first()).toHaveText('New purchase order')
  await expect(popup(page).getByPlaceholder('e.g. LED-24')).toHaveValue(`QP-${n}`)
  await popup(page).locator('.field', { hasText: 'Standard cost' }).locator('input').fill('12.5')
  await popup(page).getByTestId('item-barcode').fill(`77${n}`)
  await shot(page, 'qc-05-po-item-more-details-popup')
  // and back to the short popup without losing anything
  await popup(page).getByTestId('quick-less').click()
  await expect(page.locator('.drawer.drawer-quick-big')).toHaveCount(0)
  await expect(popup(page).getByPlaceholder('e.g. LED-24')).toHaveValue(`QP-${n}`)
  await popup(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.locator('.toast').last()).toContainText(`Item QP-${n} created`)
  await expect(page.getByTestId(`qty-QP-${n}`)).toHaveValue('1')
  const it = await apiGet<{ barcode: string; cost?: string; standardCost?: string }>(page, `/items/QP-${n}`)
  expect(it.barcode).toBe(`77${n}`)
  await page.getByTestId(`qty-QP-${n}`).fill('5')
  await page.locator('.drawer').last().getByRole('button', { name: 'Issue purchase order' }).click()
  await expect(page.locator('.toast').last()).toContainText(/Purchase order PO-\d{4}-\d{5} issued/)
  await shot(page, 'qc-06-po-issued-with-new-item')
})

test('Esc or Back on a popup returns to the document as it was; the popup underneath a popup (new unit from new item) picks back too', async ({ page }) => {
  const n = uniq()
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await page.getByTestId('line-add-item').selectOption(NEW)
  await page.keyboard.press('Escape')
  await expect(page.locator('.drawer-quick')).toHaveCount(0)
  await expect(page.getByTestId('so-customer').locator('option:checked')).toHaveText('Desert Rose Interiors')
  await expect(page.getByTestId('inv-save')).toBeVisible()
  // new item, and in it a new unit
  await page.getByTestId('line-add-item').selectOption(NEW)
  await popup(page).getByTestId('item-uom').selectOption(NEW)
  await expect(popup(page).locator('h2')).toHaveText('New unit')
  await expect(page.locator('[data-under] .drawer h2').filter({ hasText: 'New sales invoice' })).toHaveCount(1)
  await popup(page).getByTestId('unit-symbol').fill(`Q${n.slice(-3)}`)
  await popup(page).getByTestId('unit-save').click()
  await expect(popup(page).locator('h2')).toHaveText('New item')
  await expect(popup(page).getByTestId('item-uom').locator('option:checked')).toContainText(`Q${n.slice(-3)}`)
  await popup(page).getByRole('button', { name: 'Back' }).click()
  await expect(page.locator('.drawer-quick')).toHaveCount(0)
  await expect(page.getByTestId('so-customer').locator('option:checked')).toHaveText('Desert Rose Interiors')
  await closeAll(page)
})

test('finance: receipt bank account and bill supplier and expense account as popups with only required fields', async ({ page }) => {
  const n = uniq()
  await signIn(page, 'arjun')
  await page.goto('/#/finance/receipts')
  await page.getByRole('button', { name: /Receive payment|New receipt/ }).first().click()
  await page.getByTestId('rcpt-bank').selectOption(NEW)
  await popupOver(page, 'New bank account', 'New customer receipt', ['Bank', 'Account name', 'Account number', 'Currency'])
  await shot(page, 'qc-07-receipt-new-bank-popup')
  await popup(page).getByTestId('bank-name').fill(`Quick Bank ${n}`)
  await popup(page).getByTestId('bank-acc-name').fill('Marwa Coast Trading LLC')
  await popup(page).getByTestId('bank-acc-no').fill(`1019${n}`)
  await popup(page).getByTestId('bank-save').click()
  await expect(page.locator('.toast').last()).toContainText('Bank account added as ledger')
  await expect(page.getByTestId('rcpt-bank').locator('option:checked')).toContainText(`Quick Bank ${n}`)
  await closeAll(page)
  // bill: finance may add accounts but not suppliers (suppliers are CRM masters, view only for finance)
  await page.goto('/#/finance/bills'); await page.getByTestId('bill-new').click()
  // with goods received but not billed the bill opens on Match a purchase order: an expense bill has the supplier list
  await page.getByRole('button', { name: 'Expense (no PO)' }).click()
  await expect(page.getByTestId('bill-supplier').locator(`option[value="${NEW}"]`)).toHaveCount(0)
  await page.getByTestId('bill-supplier').selectOption({ index: 1 })
  const acc = page.locator('.drawer').last().locator('select:has(option[value="__new__"])', { hasText: 'New account' }).first()
  await acc.selectOption(NEW)
  await expect(popup(page).locator('h2')).toHaveText('New ledger account')
  await expect(popup(page).locator('.drawer-body .field')).toHaveCount(3)
  await popup(page).getByTestId('acc-name').fill(`Quick Expense ${n}`)
  await shot(page, 'qc-08-bill-new-account-popup')
  await popup(page).getByTestId('acc-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Account \d+ created/)
  await expect(acc.locator('option:checked')).toContainText(`Quick Expense ${n}`)
  await closeAll(page)
})

test('roles: "+ New …" only where the role may create it; the Sharjah storekeeper adds an item from a transfer', async ({ page }) => {
  const n = uniq()
  // sales: may add customers, not items
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await expect(page.getByTestId('so-customer').locator(`option[value="${NEW}"]`)).toHaveCount(1)
  await expect(page.getByTestId('line-add-item').locator(`option[value="${NEW}"]`)).toHaveCount(0)
  await page.getByTestId('so-customer').selectOption(NEW)
  await popupOver(page, 'New customer', 'New sales invoice', ['Company name', 'Phone', 'City / emirate'])
  await popup(page).locator('.field', { hasText: 'Company name' }).locator('input').fill(`Sales Lead Co ${n}`)
  await popup(page).getByTestId('party-phone').fill('+971 4 555 0104')
  await popup(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByTestId('so-customer').locator('option:checked')).toContainText(`Sales Lead Co ${n}`)
  await shot(page, 'qc-09-sales-new-customer-picked-no-new-item')
  await signOut(page)
  // warehouse: items yes, from a transfer
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/transfers')
  await page.getByTestId('new-transfer').click()
  await page.getByTestId('line-add-item').selectOption(NEW)
  await popupOver(page, 'New item', 'New stock transfer', ['SKU', 'Stock unit', 'Item name', 'Stock category'])
  await popup(page).getByPlaceholder('e.g. LED-24').fill(`QT-${n}`)
  await popup(page).locator('.field', { hasText: 'Item name' }).locator('input').fill(`Store Item ${n}`)
  await popup(page).getByTestId('item-category').selectOption({ label: 'Accessories' })
  await popup(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByTestId(`qty-QT-${n}`)).toBeVisible()
  await shot(page, 'qc-10-storekeeper-item-on-transfer')
  await signOut(page)
  // HR: no sales or buying screens at all
  await signIn(page, 'mariam')
  await page.goto('/#/sales/invoices')
  await expect(page.getByTestId('inv-new')).toHaveCount(0)
  await shot(page, 'qc-11-hr-no-invoice')
})

test('phone: the popup fits a 390-wide screen and picks back', async ({ page }) => {
  const n = uniq()
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  await page.getByTestId('line-add-item').selectOption(NEW)
  const box = await popup(page).boundingBox()
  expect(box!.width).toBeLessThanOrEqual(390)
  await shot(page, 'qc-12-phone-new-item-popup')
  await popup(page).getByPlaceholder('e.g. LED-24').fill(`QM-${n}`)
  await popup(page).locator('.field', { hasText: 'Item name' }).locator('input').fill(`Phone Item ${n}`)
  await popup(page).getByTestId('item-category').selectOption({ label: 'Accessories' })
  await popup(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByTestId(`qty-QM-${n}`)).toBeVisible()
})

test('owner: new supplier from a purchase bill is a popup and is picked on the bill', async ({ page }) => {
  const n = uniq()
  await signIn(page, 'layla')
  await page.goto('/#/finance/bills'); await page.getByTestId('bill-new').click()
  // with goods received but not billed the bill opens on Match a purchase order: an expense bill has the supplier list
  await page.getByRole('button', { name: 'Expense (no PO)' }).click()
  await page.getByTestId('bill-supplier').selectOption(NEW)
  await popupOver(page, 'New supplier', 'New purchase bill', ['Company name', 'Phone', 'City / emirate'])
  await popup(page).locator('.field', { hasText: 'Company name' }).locator('input').fill(`Quick Vendor ${n}`)
  await popup(page).getByTestId('party-phone').fill('+971 2 555 0103')
  await popup(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByTestId('bill-supplier').locator('option:checked')).toHaveText(`Quick Vendor ${n}`)
  await shot(page, 'qc-13-bill-new-supplier-picked')
  await closeAll(page)
})

test('"+ New …" is the first choice in the list, not buried under the records', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  for (const id of ['so-customer', 'so-wh', 'line-add-item']) {
    const vals = await page.getByTestId(id).locator('option').evaluateAll(os => os.map(o => (o as HTMLOptionElement).value))
    // after the blank "Choose …" line, if the list has one
    expect(vals.indexOf(NEW), id).toBeLessThanOrEqual(1)
  }
  await page.getByTestId('line-add-item').selectOption(NEW)
  const cat = await popup(page).getByTestId('item-category').locator('option').evaluateAll(os => os.map(o => (o as HTMLOptionElement).value))
  expect(cat.indexOf(NEW)).toBeLessThanOrEqual(1)
  await closeAll(page)
})

test('what was typed in the dropdown search before "+ New …" is the new record\'s name in the popup', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('inv-new').click()
  // the dropdown search leaves the typed text on the list as data-typed, just before it picks "+ New …"
  const pickNew = async (id: string, typed: string) => { await page.getByTestId(id).evaluate((el, t) => { (el as HTMLElement).dataset.typed = t }, typed); await page.getByTestId(id).selectOption(NEW) }
  await pickNew('so-customer', 'Palm Fit-Out ')
  await expect(popup(page).locator('.field', { hasText: 'Company name' }).locator('input')).toHaveValue('Palm Fit-Out')
  await shot(page, 'qc-14-typed-name-prefilled')
  await page.keyboard.press('Escape')
  await pickNew('line-add-item', 'Track light 30W')
  await expect(popup(page).locator('.field', { hasText: 'Item name' }).locator('input')).toHaveValue('Track light 30W')
  // a value list inside the popup: stock category
  await popup(page).getByTestId('item-category').evaluate(el => { (el as HTMLElement).dataset.typed = 'Track Lights' })
  await popup(page).getByTestId('item-category').selectOption(NEW)
  await expect(page.getByTestId('item-category-new-name')).toHaveValue('Track Lights')
  await closeAll(page)
})
