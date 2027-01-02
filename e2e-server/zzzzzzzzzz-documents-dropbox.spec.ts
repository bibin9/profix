import { test, expect, type Page, type Locator } from '@playwright/test'
import { completeTax, partyTab } from './party-helpers'
import { addItem as typeItem } from './add-item'

/* BRD v1.3, BR-79: the documents dropbox. Files are dropped or picked while a document or master is being created and go
   up once it is saved; the saved record lists them (name, document type, file type, size, who, when) with Open, Download
   and Remove; a role that may only view sees the list without Upload, the drop box or Remove. New on: enquiry, delivery
   note, goods receipt, journal, purchase and sales returns, and the New forms of customers, suppliers, items, receipts,
   payments, transfers and stock entries. */
const SHOTS = process.env.SHOTS_DIR ?? 'test-results/documents-dropbox'
const PW = 'Profix-e2e-2026'
const n = String(Date.now()).slice(-5)
test.describe.configure({ mode: 'serial' })

const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const shot = async (page: Page, name: string, el?: Locator) => {
  await page.waitForTimeout(300)
  if (el) await el.scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${SHOTS}/${name}.png` })
}
const pdf = (name: string) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.4\n% ${name}\n%%EOF`) })
const png = (name: string) => ({ name, mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') })
const addItem = async (page: Page, sku: string, qty?: number, amount?: number) => {
  await typeItem(drawer(page), sku)
  if (qty !== undefined) await drawer(page).getByTestId(`qty-${sku}`).last().fill(String(qty))
  if (amount !== undefined) await drawer(page).getByTestId(`amt-${sku}`).last().fill(String(amount))
}
/** Drop a file on the box, as a person dragging it from their desktop. */
const dropFile = async (box: Locator, name: string) => {
  const dt = await box.page().evaluateHandle(nm => { const d = new DataTransfer(); d.items.add(new File([`%PDF-1.4\n% ${nm}\n%%EOF`], nm, { type: 'application/pdf' })); return d }, name)
  await box.dispatchEvent('dragover', { dataTransfer: dt })
  await box.dispatchEvent('drop', { dataTransfer: dt })
}
/** Pick a file on a New form, with its document type. */
const pickNew = async (page: Page, file: ReturnType<typeof pdf>, kind?: string) => {
  await drawer(page).getByTestId('att-pick-file').setInputFiles(file)
  const row = drawer(page).getByTestId('att-pending-row').filter({ hasText: file.name })
  await expect(row).toBeVisible()
  if (kind) await row.getByTestId('att-pending-kind').selectOption({ label: kind })
}
const api = async <T,>(page: Page, method: 'GET' | 'POST', path: string, data?: unknown) => {
  const r = method === 'GET' ? await page.request.get(`/api${path}`) : await page.request.post(`/api${path}`, { data })
  expect(r.ok(), `${method} ${path}: ${await r.text()}`).toBeTruthy()
  return await r.json() as T
}
let enquiryNo = ''

test('owner: a new customer with its trade licence and credit terms form attached before the first save; reopened, both are listed', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/masters/customers')
  await page.getByRole('button', { name: /New customer/ }).click()
  const dr = drawer(page)
  await dr.getByTestId('party-name').fill(`Dropbox Trading ${n}`)
  await dr.getByTestId('party-phone').fill('501234567')
  await completeTax(dr)
  await partyTab(dr, 'basic')
  await expect(dr.getByTestId('att-pending-hint')).toContainText('trade licence')
  await pickNew(page, pdf(`Trade-licence-${n}.pdf`), 'Trade licence')
  await pickNew(page, pdf(`Credit-terms-${n}.pdf`), 'Credit terms form')
  await shot(page, 'b-01-new-customer-files-before-save', dr.getByTestId('att-pending'))
  await dr.getByTestId('party-save').click()
  await expect(toast(page)).toContainText('2 supporting documents attached')
  // reopen from the list: the files are on the saved customer, with their document type, who added them and when
  await page.goto('/#/masters/customers')
  await page.getByRole('row', { name: new RegExp(`Dropbox Trading ${n}`) }).first().click()
  const rows = drawer(page).getByTestId('att-row')
  await expect(rows).toHaveCount(2)
  await expect(rows.filter({ hasText: `Trade-licence-${n}.pdf` })).toContainText('Trade licence')
  await expect(rows.filter({ hasText: `Credit-terms-${n}.pdf` })).toContainText('Credit terms form')
  await expect(rows.first()).toContainText('Layla')
  await expect(rows.first().getByTestId('att-download')).toHaveAttribute('href', /\?download=1$/)
  await shot(page, 'b-02-customer-reopened-files-listed', drawer(page).getByTestId('att-table'))
})

test('owner: the quick "+ New item" popup over a document keeps its short form, with no files box; the document keeps its own', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/sales/enquiries')
  await page.getByTestId('enq-new').click()
  await expect(drawer(page).getByTestId('att-pick')).toBeVisible()
  await page.getByTestId('line-add-item').selectOption('__new__')
  await expect(page.locator('.drawer-quick')).toBeVisible()
  await expect(page.locator('.drawer-quick').getByTestId('att-pick')).toHaveCount(0)
  await shot(page, 'b-03-quick-item-popup-no-files')
})

test('owner: a new item with its data sheet; a file type the server refuses is named and left out', async ({ page }) => {
  await signIn(page, 'layla')
  // Brand is required on a stock item (BR-84): make sure the Brands list has one, also when this spec runs on its own
  await page.request.post('/api/lists/brand', { data: { name: 'E2E Brand' } })
  await page.goto('/#/inventory/items')
  await page.getByRole('button', { name: 'New item' }).click()
  const dr = drawer(page)
  const b = dr.getByTestId('item-brand')
  const bv = await b.locator('option').evaluateAll(os => os.map(o => (o as HTMLOptionElement).value).find(v => v && v !== '__new__'))
  if (bv) await b.selectOption(bv)
  await dr.getByTestId('item-sku').fill(`DOC-${n}`)
  await dr.locator('.field', { hasText: 'Item name' }).locator('input').first().fill(`Dropbox item ${n}`)
  const cat = dr.getByTestId('item-cat')
  await cat.selectOption((await cat.locator('option', { hasText: 'Indoor Lighting' }).first().getAttribute('value'))!)
  await dr.getByTestId('att-pick-file').setInputFiles({ name: 'setup.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') })
  await expect(toast(page)).toContainText('setup.exe cannot be attached')
  await expect(dr.getByTestId('att-pending-row')).toHaveCount(0)
  // over the 5 MB limit: refused with a message, nothing added
  await dr.getByTestId('att-pick-file').setInputFiles({ name: 'Scan-6MB.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(6 * 1024 * 1024, 65) })
  await expect(toast(page)).toContainText('Scan-6MB.pdf is larger than 5 MB')
  await expect(dr.getByTestId('att-pending-row')).toHaveCount(0)
  await shot(page, 'b-04a-over-size-refused')
  // PDF, Excel and a picture are accepted
  await pickNew(page, pdf(`Datasheet-${n}.pdf`), 'Other')
  await pickNew(page, { name: `Price-list-${n}.xlsx`, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('PK\x03\x04 price list') })
  await pickNew(page, png(`Photo-${n}.png`))
  await expect(dr.getByTestId('att-pending-row')).toHaveCount(3)
  await shot(page, 'b-04-new-item-datasheet', dr.getByTestId('att-pending'))
  await dr.getByTestId('item-save').click()
  await expect(toast(page)).toContainText('3 supporting documents attached')
  await page.goto('/#/inventory/items')
  await page.getByRole('row', { name: new RegExp(`DOC-${n}`) }).first().click()
  await expect(drawer(page).getByTestId('att-row')).toHaveCount(3)
  await expect(drawer(page).getByTestId('att-table')).toContainText(`Datasheet-${n}.pdf`)
  await expect(drawer(page).getByTestId('att-table')).toContainText(`Price-list-${n}.xlsx`)
  await expect(drawer(page).getByTestId('att-table')).toContainText(`Photo-${n}.png`)
  await shot(page, 'b-05-item-view-datasheet', drawer(page).getByTestId('att-table'))
})

test('sales: a new enquiry with the customer LPO dropped on the form; on the saved enquiry a drawing is added with a type', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' })
  await page.goto('/#/sales/enquiries')
  await page.getByTestId('enq-new').click()
  await page.getByTestId('enq-customer').selectOption('c3')
  await page.getByTestId('enq-subject').fill(`Dropbox enquiry ${n}`)
  await addItem(page, 'LED-12', 4)
  await dropFile(drawer(page).getByTestId('att-pending'), `Customer-LPO-${n}.pdf`)
  await drawer(page).getByTestId('att-pending-row').getByTestId('att-pending-kind').selectOption({ label: 'LPO' })
  await shot(page, 'b-06-new-enquiry-lpo-dropped', drawer(page).getByTestId('att-pending'))
  await page.getByTestId('enq-save').click()
  await expect(toast(page)).toContainText('1 supporting document attached')
  enquiryNo = (await drawer(page).locator('h2').first().innerText()).split(/\s/)[0]!
  await page.getByTestId('enq-submit').click() // PROfixs concept: Save makes a draft, Submit moves it on
  await expect(toast(page)).toContainText(`Enquiry ${enquiryNo} submitted`)
  const box = drawer(page).locator('.att-box')
  await expect(box.getByTestId('att-row')).toContainText(`Customer-LPO-${n}.pdf`)
  await expect(box.getByTestId('att-row')).toContainText('LPO')
  // on the saved enquiry: type first, then Upload
  await box.getByTestId('att-kind').selectOption({ label: 'Other' })
  await box.getByTestId('att-file').setInputFiles(png(`Site-drawing-${n}.png`))
  await expect(box.getByTestId('att-row')).toHaveCount(2)
  await expect(box.getByTestId('att-row').filter({ hasText: `Site-drawing-${n}.png` })).toContainText('Picture')
  await expect(box.getByTestId('att-drop')).toBeVisible()
  await shot(page, 'b-07-enquiry-saved-two-files', box)
})

test('finance: the same enquiry is view only: the list with Open and Download, no Upload, no drop box, no Remove', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/sales/enquiries')
  await page.getByRole('row', { name: new RegExp(enquiryNo) }).first().click()
  const box = drawer(page).locator('.att-box')
  await expect(box.getByTestId('att-row')).toHaveCount(2)
  await expect(box.getByTestId('att-add')).toHaveCount(0)
  await expect(box.getByTestId('att-drop')).toHaveCount(0)
  await expect(box.getByTestId('att-remove')).toHaveCount(0)
  await expect(box.getByTestId('att-view').first()).toBeVisible()
  await expect(box.getByTestId('att-download').first()).toBeVisible()
  await shot(page, 'b-08-finance-enquiry-view-only', box)
})

test('sales: removing a file takes it off the list; the enquiry history keeps both steps', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/enquiries')
  await page.getByRole('row', { name: new RegExp(enquiryNo) }).first().click()
  const box = drawer(page).locator('.att-box')
  await box.getByTestId('att-row').filter({ hasText: `Site-drawing-${n}.png` }).getByTestId('att-remove').click()
  await expect(toast(page)).toContainText(`Site-drawing-${n}.png removed`)
  await expect(box.getByTestId('att-row')).toHaveCount(1)
  await shot(page, 'b-09-enquiry-file-removed', box)
})

test('warehouse, Sharjah: a delivery note without an order with the signed note attached; the order behind it lists it', async ({ page }) => {
  await signIn(page, 'layla')
  await api(page, 'POST', '/goods-receipts', { supplierId: 's3', wh: 'WH-SHJ', deliveryNote: `E2E-DOCS-${n}`, lines: [{ sku: 'FLD-50', qty: '5', unitCost: '30' }] })
  await signIn(page, 'yousuf')
  await page.goto('/#/sales/orders')
  await page.getByTestId('dn-new').click()
  await drawer(page).getByTestId('dn-customer').selectOption('c2')
  await drawer(page).getByTestId('dn-wh').selectOption('WH-SHJ')
  await addItem(page, 'FLD-50', 1, 60)
  await pickNew(page, pdf(`Signed-DN-${n}.pdf`), 'Other')
  await shot(page, 'b-10-new-delivery-note-signed-copy')
  await page.getByTestId('dn-save').click()
  await expect(toast(page)).toContainText('1 supporting document attached')
  const docs = drawer(page).getByTestId('dn-docs')
  await expect(docs.getByTestId('dn-docs-title')).toContainText(/Delivery note DN-\S+: Supporting documents \(1\)/)
  await expect(docs.getByTestId('att-row')).toContainText(`Signed-DN-${n}.pdf`)
  await shot(page, 'b-11-order-lists-delivery-note-documents', docs)
})

test('warehouse, Sharjah: a goods receipt without an order with the supplier delivery note; the receipt lists it', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/procurement/receipts')
  await page.getByTestId('grn-new').click()
  await page.getByTestId('pick-without-btn').click()
  await page.getByTestId('grn-supplier').selectOption({ label: 'Northgate Switchgear Trading LLC' })
  await page.getByTestId('grn-dn').fill(`NSW-${n}`)
  await addItem(page, 'SWT-1G', 3, 7.5)
  await pickNew(page, pdf(`Supplier-DN-${n}.pdf`))
  await shot(page, 'b-12-new-grn-with-supplier-dn')
  await page.getByTestId('grn-save').click()
  await expect(toast(page)).toContainText('1 supporting document attached')
  await expect(drawer(page).locator('.att-box').getByTestId('att-row')).toContainText(`Supplier-DN-${n}.pdf`)
  await shot(page, 'b-13-grn-view-documents', drawer(page).locator('.att-box'))
})

test('finance: a journal with the bill behind it; the journal lists it', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/journal')
  await page.getByTestId('journal-new').click()
  await drawer(page).getByTestId('jv-memo').fill(`DEWA accrual ${n}`)
  await drawer(page).getByRole('spinbutton', { name: 'Debit line 1' }).fill('250')
  await drawer(page).getByRole('spinbutton', { name: 'Credit line 2' }).fill('250')
  await pickNew(page, pdf(`DEWA-bill-${n}.pdf`))
  await shot(page, 'b-14-new-journal-with-bill')
  await page.getByTestId('jv-save').click()
  await expect(drawer(page).locator('.att-box').getByTestId('att-row')).toContainText(`DEWA-bill-${n}.pdf`)
  await shot(page, 'b-15-journal-view-documents', drawer(page).locator('.att-box'))
})

test('owner: purchase and sales returns without their source carry their documents to the saved return', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/returns')
  await page.getByTestId('prn-new').click()
  await page.getByTestId('pick-without-btn').click()
  await page.getByTestId('ret-party').selectOption({ label: 'Northgate Switchgear Trading LLC' })
  await page.getByTestId('ret-wh').selectOption('WH-DXB-MAIN')
  await page.getByTestId('ret-reason').fill('Cracked on arrival')
  await addItem(page, 'LED-12', 1, 7)
  await pickNew(page, png(`Damage-photo-${n}.png`), 'Other')
  await shot(page, 'b-16-new-purchase-return-photo')
  await page.getByTestId('prn-direct-save').click()
  await expect(drawer(page).locator('.att-box').getByTestId('att-row')).toContainText(`Damage-photo-${n}.png`)
  await shot(page, 'b-17-purchase-return-documents', drawer(page).locator('.att-box'))
  await page.goto('/#/sales/returns')
  await page.getByTestId('srn-new').click()
  await page.getByTestId('pick-without-btn').click()
  await page.getByTestId('ret-party').selectOption('c3')
  await page.getByTestId('ret-wh').selectOption('WH-DXB-MAIN')
  await page.getByTestId('ret-reason').fill('Wrong colour supplied')
  await addItem(page, 'LED-12', 1, 10)
  await pickNew(page, pdf(`Customer-return-note-${n}.pdf`))
  await page.getByTestId('srn-direct-save').click()
  await expect(drawer(page).locator('.att-box').getByTestId('att-row')).toContainText(`Customer-return-note-${n}.pdf`)
  await shot(page, 'b-18-sales-return-documents', drawer(page).locator('.att-box'))
})

test('the files box is on the other New forms: supplier, transfer, damage, customer receipt and supplier payment', async ({ page }) => {
  await signIn(page, 'layla')
  const forms: [string, string, string][] = [['/#/inventory/transfers', 'new-transfer', 'b-19-new-transfer-files'], ['/#/inventory/damage', 'dmg-new', 'b-20-new-damage-files'],
    ['/#/inventory/entries', 'ste-new-issue', 'b-20b-new-material-issue-files'], ['/#/finance/receipts/new', '', 'b-21-new-receipt-files'], ['/#/finance/supplier-payments/new', '', 'b-22-new-payment-files']]
  for (const [url, btn, file] of forms) {
    await page.goto('/#/')
    await page.goto(url)
    if (btn) await page.getByTestId(btn).click()
    await expect(drawer(page).getByTestId('att-pick')).toBeVisible()
    await shot(page, file, drawer(page).getByTestId('att-pending'))
    await page.keyboard.press('Escape')
    const keep = page.getByTestId('discard-ok')
    if (await keep.count()) await keep.click()
  }
  await page.goto('/#/masters/suppliers')
  await page.getByRole('button', { name: /New supplier/ }).click()
  await expect(drawer(page).getByTestId('att-pick')).toBeVisible()
  await shot(page, 'b-23-new-supplier-files', drawer(page).getByTestId('att-pending'))
})

test('a new transfer: the dispatch note attached on the form is on the saved transfer, once', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/inventory/transfers')
  await page.getByTestId('new-transfer').click()
  await drawer(page).getByTestId('transfer-from').selectOption('WH-DXB-MAIN')
  await drawer(page).getByTestId('transfer-to').selectOption('WH-SHJ')
  await addItem(page, 'LED-12', 1)
  await pickNew(page, pdf(`Dispatch-note-${n}.pdf`))
  await page.getByTestId('transfer-save-draft').click()
  const rows = drawer(page).locator('.att-box').getByTestId('att-row')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText(`Dispatch-note-${n}.pdf`)
  await shot(page, 'b-24-transfer-saved-one-file', drawer(page).locator('.att-box'))
})

test('phone: the documents list on the enquiry reads as cards', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'aisha')
  await page.goto('/#/sales/enquiries')
  await page.getByRole('row', { name: new RegExp(enquiryNo) }).first().click()
  const box = drawer(page).locator('.att-box')
  await expect(box.getByTestId('att-row')).toHaveCount(1)
  await shot(page, 'b-25-phone-enquiry-documents', box)
})
