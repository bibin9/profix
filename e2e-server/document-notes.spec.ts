import { test, expect, type Page, type APIRequestContext } from '@playwright/test'
import { throughViewer } from './party-helpers'

/* 28 Dec 2026 (client): notes under every document and master, as in Zoho: closed until opened, newest on top, with who wrote
   each and when. One record of every kind is made; a colleague is named in a note on each and opens it from the bell. Then by
   role, on a phone, in Arabic, and what a print must not have. */
const SHOTS = process.env.SHOTS_DIR ?? 'test-results/document-notes'
const PW = 'Profix-e2e-2026', NAME = 'Nadia Farouk'
test.describe.configure({ mode: 'serial' })
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

const post = async (q: APIRequestContext, url: string, data: object = {}, method: 'post' | 'put' = 'post') => { const r = await q[method](`/api${url}`, { data, headers: { 'x-requested-with': 'profix' } }); expect(r.ok(), `${url}: ${await r.text()}`).toBe(true); return await r.json() as R }
const get = async (q: APIRequestContext, url: string) => { const r = await q.get(`/api${url}`); expect(r.ok(), `${url}: ${await r.text()}`).toBe(true); return await r.json() as R }
const FIRST = 'Harbour-camel-lantern-41', OWN = 'Lantern-harbour-camel-52'
const as = (q: APIRequestContext, who: string, password = who === 'nadia' ? OWN : PW) => post(q, '/auth/login', { email: `${who}@marwacoast.example`, password })
const open = async (page: Page, who: string, at = '/') => { await page.context().clearCookies(); await as(page.request, who); await page.goto(at); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }
const notes = (page: Page) => page.getByTestId('doc-notes').last()
const panel = async (page: Page, spec: object) => { await page.goto(`/?panel=${encodeURIComponent(JSON.stringify(spec))}#/reports/home`); await expect(notes(page)).toBeVisible({ timeout: 15_000 }) }
const shot = async (page: Page, name: string) => { await page.waitForTimeout(350); if (/^(flow|role)/.test(name)) await notes(page).evaluate(el => el.scrollIntoView({ block: 'center' })); await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
/** Nothing in the notes is wider than its box or cut off. */
const fits = async (page: Page) => expect(await notes(page).evaluate(el => [...el.querySelectorAll('*')].filter(x => { const a = x.getBoundingClientRect(), b = el.getBoundingClientRect(); return a.width > 0 && (a.right > b.right + 1 || a.left < b.left - 1) }).map(x => x.outerHTML.slice(0, 80)))).toEqual([])

const day = (n = 0) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)
const made: { kind: string; id: string }[] = []
const of = (kind: string) => made.find(m => m.kind === kind)!.id
let nadia = ''
const said = (kind: string) => kind.replace(/_/g, ' ')

test('one of every kind of document and master, and a note on each naming a colleague', async ({ request: q }) => {
  test.setTimeout(120_000)
  await as(q, 'layla')
  nadia = (await post(q, '/users', { email: 'nadia@marwacoast.example', name: NAME, roleId: 'owner', branches: 'all', password: FIRST })).id
  await as(q, 'nadia', FIRST); await post(q, '/auth/change-password', { current: FIRST, next: OWN }); await as(q, 'layla')
  const add = (kind: string, id: string) => { expect(id, kind).toBeTruthy(); made.push({ kind, id }) }
  const W = 'WH-DXB-MAIN', line = { sku: 'LED-12', qty: 4, unitPrice: '40' }
  const cust = await post(q, '/customers', { name: 'Al Noor Fitout LLC', phone: '0501239001', city: 'Dubai', creditDays: 30 }), sup = await post(q, '/suppliers', { name: 'Bright Lamps Trading', phone: '0501239002', city: 'Dubai', creditDays: 30 })
  add('customer', cust.id); add('supplier', sup.id); add('item', 'LED-12')
  // selling
  add('enquiry', (await post(q, '/enquiries', { customerId: cust.id, subject: 'Warehouse lights', branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty: 3 }] })).id)
  add('quotation', (await post(q, '/quotations', { customerId: cust.id, branchId: 'BR-DXB', date: day(), validUntil: day(20), lines: [line] })).id)
  const so = await post(q, '/sales-orders', { customerId: cust.id, wh: W, lines: [line] }); await post(q, `/sales-orders/${so.id}/confirm`); add('sales_order', so.id)
  const inv = await post(q, `/sales-orders/${so.id}/invoice`, { date: day(), deliver: true }); add('sales_invoice', inv.id); add('delivery_note', inv.delivery.id)
  add('credit_note', (await post(q, `/sales-invoices/${inv.id}/credit-note`, { reason: 'Damaged', lines: [{ lineNo: 1, qty: 1, returnQty: 1 }] })).creditNote.id)
  add('customer_receipt', (await post(q, '/customer-receipts', { customerId: cust.id, bankAccount: '1110', amount: '20', allocations: [{ invoiceId: inv.id, amount: '20' }] })).id)
  add('customer_advance', (await post(q, '/customer-advances', { partyId: cust.id, amount: '500', bankAccount: '1110', branchId: 'BR-DXB' })).id)
  add('pdc', (await post(q, '/pdcs/receive', { customerId: cust.id, chequeNo: '004512', bankName: 'Emirates NBD', chequeDate: day(30), amount: '30', invoiceIds: [inv.id] })).id)
  // buying
  add('material_request', (await post(q, '/material-requests', { wh: W, neededBy: day(7), purpose: 'Site store', lines: [{ sku: 'LED-12', qty: 5 }] })).id)
  add('rfq', (await post(q, '/rfqs', { wh: W, dueDate: day(3), supplierIds: ['s2', 's3'], lines: [{ sku: 'LED-12', qty: 5 }] })).id)
  const po = await post(q, '/purchase-orders', { supplierId: sup.id, wh: W, date: day(), lines: [{ sku: 'LED-12', qty: 6, unitPrice: '22' }] }); await post(q, `/purchase-orders/${po.id}/confirm`); add('purchase_order', po.id)
  const grn = await post(q, '/goods-receipts', { poId: po.id, lines: [{ lineNo: 1, qty: 5 }] }); add('goods_receipt', grn.id)
  const bill = await post(q, '/purchase-bills', { supplierId: sup.id, supplierInvoiceNo: 'BL-77', branchId: 'BR-DXB', date: day(), lines: [{ account: '6100', description: 'Store rent', unitPrice: '300' }] }); add('purchase_bill', bill.id)
  add('landed_cost', (await post(q, '/landed-costs', { receiptId: grn.id, supplierId: sup.id, supplierInvoiceNo: 'FR-1', charges: [{ label: 'Freight', amount: 50, vat: true }] })).id)
  add('supplier_payment', (await post(q, '/supplier-payments', { supplierId: sup.id, date: day(), bankAccount: '1110', amount: '40', allocations: [{ billId: bill.id, amount: '40' }] })).id)
  add('supplier_advance', (await post(q, '/supplier-advances', { partyId: sup.id, amount: '100', bankAccount: '1110', branchId: 'BR-DXB' })).id)
  add('purchase_return', (await post(q, '/purchase-returns', { poId: po.id, reason: 'Wrong rating', lines: [{ lineNo: 1, qty: 1 }] })).id)
  add('letter_of_credit', (await post(q, '/lcs', { supplierId: 's4', branchId: 'BR-DXB', bankAccount: '1110', bankRef: 'LC/77', currency: 'AED', amountFx: '1000', rate: '1', marginPct: '10', terms: 'sight', lastShipment: day(20), expiry: day(40) })).id)
  // stock, books and people
  add('transfer', (await post(q, '/transfers', { fromWh: W, toWh: 'WH-SHJ', dispatch: true, lines: [{ sku: 'LED-12', qty: 3 }] })).id)
  add('adjustment', (await post(q, '/adjustments', { wh: W, reason: 'found', lines: [{ sku: 'LED-12', qty: '1', unitCost: '9' }] })).id)
  add('journal', (await post(q, '/journals', { branchId: 'BR-DXB', date: day(), narration: 'Office rent', lines: [{ account: '6100', debit: '90', credit: '0' }, { account: '1110', debit: '0', credit: '90' }] })).id)
  add('fixed_asset', (await post(q, '/assets', { name: 'Forklift', account: (await get(q, '/accounts') as unknown as R[]).find(a => /equipment|vehicle|furniture/i.test(a.name) && a.type === 'Asset')!.code, branchId: 'BR-DXB', purchaseDate: day(-60), cost: '9000', lifeMonths: 36 })).id)
  add('expense_claim', (await post(q, '/expense-claims', { empId: 'e2', lines: [{ account: '6200', description: 'Taxi', amount: '45', withVat: false }] })).id)
  add('posting_draft', (await post(q, '/posting-drafts', { docType: 'journal', path: '/journals', payload: { branchId: 'BR-DXB', date: day(), narration: 'Rent draft', lines: [{ account: '6100', debit: '70', credit: '0' }, { account: '1110', debit: '0', credit: '70' }] }, form: { memo: 'Rent draft' }, summary: { party: '', amount: '70.00', date: day(), text: 'Rent draft' } })).draft.id)
  await post(q, `/customers/${cust.id}/link`)
  const both = (await get(q, `/customers/${cust.id}`)).counterpartId as string
  await post(q, '/purchase-bills', { supplierId: both, supplierInvoiceNo: 'BL-78', branchId: 'BR-DXB', date: day(), lines: [{ account: '6100', description: 'Repairs', unitPrice: '25' }] })
  add('contra', (await post(q, '/contras', { partyId: cust.id, amount: '10' })).id)
  add('payroll_run', (await post(q, '/payroll', { month: day().slice(0, 7) })).id)
  // a return kept as a request first, where the company asks for one
  await get(q, '/process/setup')
  await post(q, '/process/templates/pt-sales/draft', { definition: { steps: { sales_return_request: 'mandatory' } } }, 'put'); await post(q, '/process/templates/pt-sales/publish', { note: 'Returns by request' })
  add('return_request', (await post(q, `/sales-invoices/${inv.id}/credit-note`, { reason: 'Too bright', lines: [{ lineNo: 1, qty: 1, returnQty: 1 }] })).returnRequest.id)
  expect(made.length).toBe(31)
})

test('the bell opens every kind with its notes open and the note in view', async ({ page }) => {
  test.setTimeout(420_000)
  page.on('dialog', d => void d.accept())
  await open(page, 'nadia')
  const wrong: string[] = []
  for (const m of made) {
    await as(page.request, 'layla')
    await post(page.request, `/doc-notes/${m.kind}/${m.id}`, { body: `Please check this ${said(m.kind)}. @${NAME}`, tell: [nadia] })
    await as(page.request, 'nadia')
    try {
      await page.goto('/#/reports/home'); await page.reload()
      await page.getByTestId('notif-btn').click()
      await page.getByTestId('notif-proc').filter({ hasText: 'named you in a note' }).first().getByRole('button').first().click({ timeout: 8000 })
      if (m.kind === 'payroll_run') await page.getByTestId('pr-list').getByRole('row').nth(1).click()
      const list = page.getByTestId('doc-notes-list').last()
      await expect(list).toContainText(`Please check this ${said(m.kind)}.`, { timeout: 8000 })
      await expect(list.getByTestId('doc-note-by').first()).toHaveText('Layla Haddad')
      await expect(list.getByTestId('doc-note-at').first()).toHaveText(/^\d{1,2} \w{3} \d{4}, \d\d:\d\d$/)
      await expect(list.locator('.note-at')).toHaveText(`@${NAME}`)
      await expect(list).toBeInViewport()
      if (!['letter_of_credit', 'contra'].includes(m.kind)) await fits(page)
      await shot(page, `desktop-${m.kind}`)
    } catch (e) { wrong.push(`${m.kind}: ${(e as Error).message.split('\n').slice(0, 3).join(' ').slice(0, 200)}`); await shot(page, `FAIL-${m.kind}`) }
  }
  expect(wrong).toEqual([])
  // the draft is submitted afterwards: the same line in the bell opens the journal it became, with the note
  await as(page.request, 'layla'); await post(page.request, `/posting-drafts/${of('posting_draft')}/submit`); await as(page.request, 'nadia')
  await page.goto('/#/reports/home'); await page.reload(); await page.getByTestId('notif-btn').click()
  await page.getByTestId('notif-proc').filter({ hasText: 'in a note on draft' }).first().getByRole('button').first().click()
  await expect(page.locator('.drawer').last()).toContainText('Manual journal')
  await expect(page.getByTestId('doc-notes-list')).toContainText('Please check this posting draft.')
})

test('sales: closed at first, open on a click, write with @, remove with a second click; typed words are kept', async ({ page }) => {
  await open(page, 'aisha')
  await panel(page, { kind: 'so', id: of('sales_order') })
  await expect(notes(page).getByTestId('doc-notes-title')).toHaveText('Notes (1)')
  await expect(page.getByTestId('doc-notes-list')).toHaveCount(0)
  await notes(page).scrollIntoViewIfNeeded(); await shot(page, 'flow-1-closed')
  await page.getByTestId('doc-notes-toggle').click()
  await expect(page.getByTestId('doc-note')).toHaveCount(1)
  await expect(page.getByTestId('doc-note-add')).toHaveCount(0)
  await expect(page.getByTestId('doc-note-remove')).toHaveCount(0)
  // typed, then closed before adding: still there when the document is opened again
  await page.getByTestId('doc-note-text').pressSequentially('Customer wants delivery before noon. @Arj')
  await expect(page.getByTestId('doc-note-people')).toHaveText('Arjun Menon')
  await shot(page, 'flow-2-colleague')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('doc-note-text')).toHaveValue('Customer wants delivery before noon. @Arjun Menon ')
  await page.getByTestId('doc-notes-toggle').click(); await page.getByTestId('doc-notes-toggle').click()
  await expect(page.getByTestId('doc-note-text')).toHaveValue('Customer wants delivery before noon. @Arjun Menon ')
  await page.getByTestId('doc-note-add').click()
  await expect(notes(page).getByTestId('doc-notes-title')).toHaveText('Notes (2)')
  await expect(page.getByTestId('doc-note').first()).toContainText('Aisha Karim')
  await expect(page.getByTestId('doc-note-text')).toHaveValue('')
  await shot(page, 'flow-3-added')
  await page.getByTestId('doc-note-text').fill('Wrong order, sorry.'); await page.getByTestId('doc-note-add').click()
  await expect(page.getByTestId('doc-note').first()).toContainText('Wrong order')
  await page.getByTestId('doc-note').first().getByTestId('doc-note-remove').click()
  await shot(page, 'flow-4-remove-asks')
  await page.getByTestId('doc-note-remove-yes').click()
  await expect(page.getByTestId('doc-note').first()).toContainText('Removed by Aisha Karim')
  await expect(page.getByTestId('doc-note').first()).not.toContainText('Wrong order')
  await expect(notes(page).getByTestId('doc-notes-title')).toHaveText('Notes (2)')
  await shot(page, 'flow-5-removed')
  // a name whose role cannot open the document: HR on a sales order
  await page.getByTestId('doc-note-text').fill('@Mariam Saeed see this.'); await page.getByTestId('doc-note-add').click()
  await expect(page.locator('.toast').filter({ hasText: 'Mariam Saeed cannot open this document' })).toBeVisible()
  // the print has none of it
  await page.getByTestId('so-print').click(); await throughViewer(page)
  const paper = page.getByTestId('print-frame').last(); await expect(paper).toBeAttached()
  const words = await paper.evaluate(x => (x as HTMLIFrameElement).contentDocument!.documentElement.outerHTML)
  expect(words).not.toContain('before noon')
})

test('finance, warehouse and HR each write on what they open; the warehouse of another branch sees nothing of a Dubai order', async ({ page }) => {
  test.setTimeout(120_000)
  const write = async (words: string, name: string) => {
    if (!await page.getByTestId('doc-note-text').isVisible()) await page.getByTestId('doc-notes-toggle').last().click()
    await page.getByTestId('doc-note-text').fill(words); await page.getByTestId('doc-note-add').click()
    await expect(page.getByTestId('doc-note').first()).toContainText(words); await shot(page, name)
  }
  await open(page, 'arjun'); await panel(page, { kind: 'invoice', id: of('sales_invoice') }); await write('Paid by cheque next week.', 'role-finance-invoice')
  await open(page, 'yousuf'); await panel(page, { kind: 'transfer', id: of('transfer') }); await write('Two boxes came open.', 'role-warehouse-transfer')
  await panel(page, { kind: 'item', sku: 'LED-12' }); await write('Top shelf, aisle 4.', 'role-warehouse-item')
  expect((await page.request.get(`/api/doc-notes/sales_order/${of('sales_order')}`)).status()).toBe(404)
  await open(page, 'mariam'); await page.goto('/#/hr/payroll'); await page.getByTestId('pr-list').getByRole('row').nth(1).click(); await write('Overtime checked.', 'role-hr-payroll')
})

test('on a phone, and in Arabic', async ({ page }) => {
  test.setTimeout(150_000)
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, 'nadia')
  for (const [spec, name] of [[{ kind: 'so', id: of('sales_order') }, 'sales_order'], [{ kind: 'invoice', id: of('sales_invoice') }, 'sales_invoice'], [{ kind: 'bill', id: of('purchase_bill') }, 'purchase_bill'], [{ kind: 'journal', id: of('journal') }, 'journal'],
    [{ kind: 'transfer', id: of('transfer') }, 'transfer'], [{ kind: 'party', type: 'customers', id: of('customer') }, 'customer'], [{ kind: 'item', sku: 'LED-12' }, 'item']] as [object, string][]) {
    await panel(page, spec)
    if (name === 'sales_order') { await notes(page).scrollIntoViewIfNeeded(); await shot(page, 'phone-closed') }
    await page.getByTestId('doc-notes-toggle').last().click()
    await page.getByTestId('doc-note-text').fill('Call before 5 PM. @'); await expect(page.getByTestId('doc-note-people')).toBeVisible()
    await notes(page).evaluate(el => el.scrollIntoView({ block: 'center' }))
    await fits(page); await shot(page, `phone-${name}`)
  }
  await page.goto('/#/procurement/lcs'); await page.getByTestId(/^notes-/).first().click()
  await expect(page.getByTestId('notes-popup').getByTestId('doc-note')).toBeVisible(); await shot(page, 'phone-letter_of_credit')
  await page.keyboard.press('Escape'); await page.goto('/#/reports/home'); await page.getByTestId('lang-toggle').click(); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await panel(page, { kind: 'so', id: of('sales_order') }); await page.getByTestId('doc-notes-toggle').click()
  await expect(notes(page)).toContainText(/الملاحظات \(.?3.?\)/)
  await notes(page).evaluate(el => el.scrollIntoView({ block: 'center' })); await fits(page); await shot(page, 'phone-arabic')
})
