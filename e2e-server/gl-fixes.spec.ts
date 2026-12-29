import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* GL verification fixes on the server build: advances applied from the invoice and the bill, purchase returns with a
   debit note, statements that follow the branch in the top bar, and journal screens with source, branch and cost centre. */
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
// the sign-in page shows before the server has heard of the sign-out: opening the app in between would still be the old user
const signOut = async (page: Page) => { await closeAll(page); const heard = page.waitForResponse('**/api/auth/logout'); await page.getByTestId('user-menu').click(); await page.getByTestId('sign-out-top').click(); await expect(page.getByTestId('server-login')).toBeVisible(); await heard }
const closeAll = async (page: Page) => { for (let k = 0; k < 5 && await page.locator('.drawer').count(); k++) await page.keyboard.press('Escape') }
// today in Dubai: the statements screens show the books as of today (a revaluation reversal may sit on tomorrow)
const todayDxb = () => new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 10)
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const apiPost = async <T,>(page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<T> }

// a branch picked here is kept for the user (14 Dec); later tests start on the user's default again
test.afterEach(() => forgetBranches())

test('customer advance: finance applies it from the invoice; the invoice is settled and the buttons go; sales sees no apply button', async ({ page }) => {
  await signIn(page, 'layla')
  await apiPost(page, '/customer-receipts', { customerId: 'c3', bankAccount: '1110', amount: '500', branchId: 'BR-DXB', reference: 'QA advance' })
  const inv = await apiPost<{ id: string; docNo: string; total: string }>(page, '/sales-invoices', { customerId: 'c3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '2', unitPrice: '100' }] })
  expect(inv.total).toBe('210.00')
  await signOut(page)
  // the salesman opens the invoice: no advance button (finance rights needed)
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' })
  await page.getByRole('row', { name: new RegExp(inv.docNo) }).first().locator('td').first().click()
  await expect(page.locator('.drawer').last()).toContainText(inv.docNo)
  await expect(page.getByTestId('adv-apply')).toHaveCount(0)
  await shot(page, 'gl-01-sales-no-apply-advance')
  await signOut(page)
  await signIn(page, 'arjun')
  await page.goto('/#/sales/invoices')
  await page.getByRole('row', { name: new RegExp(inv.docNo) }).first().locator('td').first().click()
  await expect(page.getByTestId('adv-held')).toContainText('500.00')
  await expect(page.getByTestId('adv-amount')).toHaveAttribute('placeholder', '210.00')
  await shot(page, 'gl-02-invoice-apply-advance')
  await page.getByTestId('adv-apply').click()
  await expect(page.locator('.toast').last()).toContainText(/Advance ADV-\S+ of AED 210.00 applied/)
  expect(Number((await apiGet<{ id: string; outstanding: string }[]>(page, '/sales-invoices')).find(i => i.id === inv.id)!.outstanding)).toBe(0)
  await expect(page.getByTestId('adv-apply')).toHaveCount(0)
  await expect(page.getByTestId('inv-pay')).toHaveCount(0)
  await shot(page, 'gl-03-invoice-settled-from-advance')
  expect((await apiGet<{ customer: string }>(page, '/advances/c3')).customer).toBe('290.00')
})

test('supplier advance: finance sets it against the next bill from the bill; part payment stays open', async ({ page }) => {
  await signIn(page, 'arjun')
  await apiPost(page, '/supplier-payments', { supplierId: 's3', bankAccount: '1110', amount: '60', branchId: 'BR-AUH' })
  const ref = `QA-ADV-${Date.now() % 100000}`
  const bill = await apiPost<{ id: string; total: string }>(page, '/purchase-bills', { supplierId: 's3', supplierInvoiceNo: ref, branchId: 'BR-AUH', lines: [{ account: '6200', unitPrice: '100' }] })
  expect(bill.total).toBe('105.00')
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.goto('/#/finance/bills')
  await page.getByRole('row', { name: new RegExp(ref) }).first().click()
  await expect(page.getByTestId('adv-held')).toContainText('60.00')
  await shot(page, 'gl-04-bill-apply-advance')
  await page.getByTestId('adv-apply').click()
  await expect(page.locator('.toast').last()).toContainText(/AED 60.00 applied\. AED 45.00 is still open/)
  await expect(page.getByTestId('adv-apply')).toHaveCount(0)
  await expect(page.getByTestId('bill-pay')).toBeVisible()
  await shot(page, 'gl-05-bill-part-settled-pay-remains')
  const b = (await apiGet<{ id: string; outstanding: string }[]>(page, '/purchase-bills')).find(x => x.id === bill.id)!
  expect(Number(b.outstanding)).toBe(45)
})

test('purchase return: the storekeeper sends goods back from the order; a debit note is raised; the button goes once all is back', async ({ page }) => {
  await signIn(page, 'layla')
  const po = await apiPost<{ id: string; docNo: string }>(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: '6', unitPrice: '10' }] })
  await apiPost(page, `/purchase-orders/${po.id}/confirm`, {})
  await apiPost(page, `/purchase-orders/${po.id}/receive`, {})
  // billed for 4 of the 6: two go back unbilled, then the rest after the bill
  const bill = await apiPost<{ docNo: string }>(page, '/purchase-bills', { supplierId: 's3', supplierInvoiceNo: `QA-PR-${Date.now() % 100000}`, poId: po.id, lines: [{ poLineNo: 1, qty: '4' }] })
  await signOut(page)
  await signIn(page, 'yousuf')
  await page.goto('/#/procurement/orders')
  await page.getByRole('row', { name: new RegExp(po.docNo) }).first().click()
  await page.getByTestId('po-return').click()
  await page.getByTestId('prn-qty-MCB-32').fill('6')
  await page.getByTestId('prn-reason').fill('Wrong rating delivered')
  await shot(page, 'gl-06-purchase-return-form')
  await page.getByTestId('prn-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Return PRN-\S+ posted with debit note DBN-\S+/)
  await expect(page.locator('.toast').last()).toContainText(`set off against ${bill.docNo}`)
  await shot(page, 'gl-07-purchase-return-debit-note')
  const rs = await apiGet<{ poId: string; unbilled: string; applied: string; total: string }[]>(page, '/purchase-returns')
  const r = rs.find(x => x.poId === po.id)!
  expect(r.unbilled).toBe('20.00') // 2 not yet billed at 10.00
  expect(r.applied).toBe('42.00')  // 4 billed: 40.00 + VAT 2.00 off the bill
  await closeAll(page)
  await page.goto('/#/procurement/orders')
  await page.getByRole('row', { name: new RegExp(po.docNo) }).first().click()
  await expect(page.getByTestId('po-return')).toHaveCount(0)
  await shot(page, 'gl-08-po-all-returned-no-button')
  // finance opens the debit note from Journal Entries: the return's own journal shows in its drawer
  await signOut(page)
  await signIn(page, 'arjun')
  await page.goto('/#/finance/journal')
  const dbn = (await apiGet<{ poId: string; debitNoteNo: string }[]>(page, '/purchase-returns')).find(x => x.poId === po.id)!.debitNoteNo
  await page.getByRole('row', { name: new RegExp(`${dbn}.*Purchase return`) }).first().click()
  const posting = page.locator('.drawer').last().locator('.postings')
  await expect(posting).toContainText('1300') // stock out at average cost
  await expect(posting).toContainText('2150') // the unbilled part off GRNI
  await expect(posting).toContainText('2100') // the billed part off the supplier account
  await posting.scrollIntoViewIfNeeded()
  await shot(page, 'gl-08b-debit-note-journal-from-ledger')
})

test('statements follow the branch in the top bar: trial balance, balance sheet and P&L for Sharjah agree with the server', async ({ page }) => {
  await signIn(page, 'layla')
  await page.getByTestId('branch-select').selectOption('BR-SHJ')
  await page.goto('/#/finance/trial-balance')
  await expect(page.getByTestId('stmt-branch')).toContainText('Sharjah')
  await expect(page.getByTestId('tb-check')).toContainText('Debits equal credits')
  const tb = await apiGet<{ totals: { debit: string } }>(page, `/trial-balance?branch=BR-SHJ&to=${todayDxb()}`)
  await expect(page.getByTestId('tb-check')).toContainText(Number(tb.totals.debit).toLocaleString('en-US', { minimumFractionDigits: 2 }))
  await shot(page, 'gl-09-trial-balance-sharjah')
  await page.goto('/#/finance/balance-sheet')
  await expect(page.getByTestId('stmt-branch')).toContainText('Sharjah')
  await expect(page.getByTestId('bs-check')).toContainText('Assets = Liabilities + Equity')
  await expect(page.locator('.scope-note')).toHaveCount(0)
  await shot(page, 'gl-10-balance-sheet-sharjah')
  await page.goto('/#/finance/pnl')
  await expect(page.getByTestId('stmt-branch')).toContainText('Sharjah')
  await shot(page, 'gl-11-pnl-sharjah')
  // all branches: no branch note, whole company
  await page.getByTestId('branch-select').selectOption('all')
  await page.goto('/#/finance/trial-balance')
  await expect(page.getByTestId('stmt-branch')).toHaveCount(0)
  const all = await apiGet<{ totals: { debit: string } }>(page, `/trial-balance?to=${todayDxb()}`)
  await expect(page.getByTestId('tb-check')).toContainText(Number(all.totals.debit).toLocaleString('en-US', { minimumFractionDigits: 2 }))
})

test('journal entries show the source document, branch and cost centre of each line', async ({ page }) => {
  await signIn(page, 'arjun')
  const inv = await apiPost<{ docNo: string }>(page, '/sales-invoices', { customerId: 'c2', wh: 'WH-SHJ', lines: [{ sku: 'LED-06', qty: '1', unitPrice: '30' }] })
  await apiPost(page, '/purchase-bills', { supplierId: 's3', supplierInvoiceNo: 'CC-LINE', branchId: 'BR-SHJ', costCentre: 'SALES', lines: [{ account: '6100', unitPrice: 45 }] })
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.goto('/#/finance/journal')
  const row = page.getByRole('row', { name: new RegExp(inv.docNo) }).first()
  await expect(row).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'Branch' })).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'Cost centre' })).toBeVisible()
  const salesLine = page.getByRole('row', { name: new RegExp(`${inv.docNo}.*4000.*Sharjah`) }).first()
  await expect(salesLine).toBeVisible() // its branch; no cost centre was chosen, and a branch is not one (29 Dec)
  await expect(page.getByRole('row', { name: /CC-LINE.*Sharjah.*SALES|6100.*Sharjah.*SALES/ }).first()).toBeVisible()
  await salesLine.getByRole('cell').last().scrollIntoViewIfNeeded()
  await shot(page, 'gl-12-journal-entries-source-branch-cc')
})

test('expense bill with a cost centre chosen on the form posts the expense to it', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/bills')
  await page.getByRole('button', { name: /New bill|New purchase bill/ }).first().click()
  const dr = page.locator('.drawer').last()
  await dr.getByRole('tab', { name: /Expense/ }).or(dr.getByRole('button', { name: 'Expense (no PO)' })).first().click()
  await dr.getByTestId('bill-supplier').selectOption('s3')
  await dr.getByTestId('bill-net').fill('250')
  const ref = `QA-CC-${Date.now() % 100000}`
  await dr.getByTestId('bill-ref').fill(ref)
  await dr.getByTestId('bill-cc').selectOption('HO')
  await shot(page, 'gl-13-expense-bill-cost-centre')
  await page.getByTestId('bill-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Bill BILL-\S+ recorded/)
  const gl = await apiGet<{ narration: string; lines: { account: string; costCentre: string | null }[] }[]>(page, '/gl')
  const j = gl.find(x => x.narration.includes(ref))!
  expect(j.lines.find(l => l.account === '6200')!.costCentre).toBe('HO')
})
