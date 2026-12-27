import { test, expect, type Page } from '@playwright/test'

/* Functionality list item 2 on the server: post-dated cheques, bank reconciliation and VAT 201 filing. Every step is
 * read back from the API. This file runs last on purpose: filing a VAT return locks a past quarter for the rest of the run. */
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
const closeAll = async (page: Page) => { for (let k = 0; k < 5 && await page.locator('.drawer').count(); k++) await page.keyboard.press('Escape') }
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const apiPost = async <T,>(page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<T> }
const okToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const errToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).toHaveClass(/err/) }
const addDays = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
const todayStr = () => new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 10) // today in Dubai, where the screens run
interface Pdc { id: string; no: string; chequeNo: string; status: string; partyId: string }
const pdcOf = async (page: Page, chequeNo: string) => (await apiGet<Pdc[]>(page, '/pdcs')).find(c => c.chequeNo === chequeNo)!
const openInv = async (page: Page, id: string) => Number((await apiGet<{ outstanding: string }>(page, `/sales-invoices/${id}`)).outstanding)

test('cheques received: Finance takes a cheque dated next month (it settles the invoice, cannot be deposited yet, a duplicate is refused); one dated today is deposited and clears; another is returned unpaid with a bank charge and the invoice opens again', async ({ page }) => {
  const tag = String(Date.now() % 100000)
  await signIn(page, 'layla')
  const cust = `QA Marina Interiors ${tag}`
  const c = await apiPost<{ id: string }>(page, '/customers', { name: cust, phone: '+971 4 555 0199', city: 'Dubai', creditDays: 30, creditLimit: '0' })
  const inv1 = await apiPost<{ id: string; docNo: string }>(page, '/sales-invoices', { customerId: c.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 2 }] })
  await signIn(page, 'arjun')
  await page.goto('/#/finance/cheques')
  await page.getByTestId('pdc-new-in').click()
  await page.getByTestId('pdc-party').selectOption({ label: cust })
  await page.getByTestId('pdc-no').fill(`1${tag}`)
  await page.getByTestId('pdc-bank').fill('Emirates NBD')
  await expect(page.getByTestId('pdc-date')).toHaveValue(addDays(todayStr(), 30))
  await shot(page, '421-cheque-received-form')
  await page.getByTestId('pdc-save').click()
  await okToast(page, /Cheque PDC-\S+ recorded as in hand/)
  // dated ahead: the invoice is settled now, the deposit waits for the date
  await expect(page.getByTestId('pdc-early')).toBeVisible()
  await expect(page.getByTestId('pdc-deposit')).toBeDisabled()
  await shot(page, '422-cheque-in-hand-dated-ahead')
  expect(await openInv(page, inv1.id)).toBe(0)
  expect((await pdcOf(page, `1${tag}`)).status).toBe('In hand')
  // two more invoices from the owner (Finance does not raise sales invoices)
  await closeAll(page)
  await signIn(page, 'layla')
  const inv3 = await apiPost<{ id: string }>(page, '/sales-invoices', { customerId: c.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] })
  const inv4 = await apiPost<{ id: string }>(page, '/sales-invoices', { customerId: c.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] })
  const due3 = await openInv(page, inv3.id)
  await signIn(page, 'arjun')
  await page.goto('/#/finance/cheques')
  await page.getByTestId('pdc-new-in').click()
  await page.getByTestId('pdc-party').selectOption({ label: cust })
  await page.getByTestId('pdc-no').fill(`1${tag}`)
  await page.getByTestId('pdc-bank').fill('Emirates NBD')
  await page.getByTestId('pdc-save').click()
  await errToast(page, 'already recorded for this customer') // the same cheque again is refused
  // a cheque dated today for one invoice: deposit, then cleared by the bank
  await page.getByTestId('pdc-no').fill(`2${tag}`)
  await page.getByTestId('pdc-date').fill(todayStr())
  await page.getByTestId('pdc-amount').fill(String(due3))
  await page.getByTestId('pdc-save').click()
  await okToast(page, /recorded as in hand/)
  await expect(page.getByTestId('pdc-early')).toHaveCount(0)
  await page.getByTestId('pdc-deposit').click()
  await okToast(page, /deposited to/)
  await expect(page.getByTestId('pdc-deposit')).toHaveCount(0)
  await page.getByTestId('pdc-clear').click()
  await okToast(page, /cleared\. The money is in/)
  await expect(page.getByTestId('pdc-clear')).toHaveCount(0)
  await shot(page, '423-cheque-cleared')
  expect((await pdcOf(page, `2${tag}`)).status).toBe('Cleared')
  // the last one comes back unpaid: the invoice is open again and the bank charge is booked
  await closeAll(page)
  await page.getByTestId('pdc-new-in').click()
  await page.getByTestId('pdc-party').selectOption({ label: cust })
  await page.getByTestId('pdc-no').fill(`3${tag}`)
  await page.getByTestId('pdc-bank').fill('ADCB')
  await page.getByTestId('pdc-date').fill(todayStr())
  await page.getByTestId('pdc-save').click()
  await okToast(page, /recorded as in hand/)
  expect(await openInv(page, inv4.id)).toBe(0)
  await page.getByTestId('pdc-deposit').click()
  await okToast(page, /deposited/)
  await page.getByTestId('pdc-reason').fill('Insufficient funds')
  await page.getByTestId('pdc-charge').fill('105')
  await page.getByTestId('pdc-bounce').click()
  await okToast(page, /returned\. The invoices are open again/)
  await expect(page.getByTestId('pdc-bounced').last()).toContainText('Insufficient funds')
  await expect(page.getByTestId('pdc-bounce')).toHaveCount(0)
  await shot(page, '424-cheque-returned-unpaid')
  expect((await pdcOf(page, `3${tag}`)).status).toBe('Bounced')
  expect(await openInv(page, inv4.id)).toBeGreaterThan(0)
})

test('cheques issued: Finance pays a supplier by a cheque dated today and the bank pays it; another is stopped and the bill opens again; Sales sees no cheque buttons and the server refuses them', async ({ page }) => {
  const tag = String(Date.now() % 100000)
  await signIn(page, 'arjun')
  const sup = `QA Gulf Logistics ${tag}`
  const s = await apiPost<{ id: string }>(page, '/suppliers', { name: sup, phone: '+971 6 555 0142', city: 'Sharjah', creditDays: 30 })
  const b1 = await apiPost<{ id: string }>(page, '/purchase-bills', { supplierId: s.id, supplierInvoiceNo: `GL-${tag}-1`, branchId: 'BR-DXB', lines: [{ account: '6100', description: 'Warehouse rent', unitPrice: '1000' }] })
  await page.goto('/#/finance/cheques')
  await page.getByTestId('pdc-new-out').click()
  await page.getByTestId('pdc-party').selectOption({ label: sup })
  await page.getByTestId('pdc-no').fill(`5${tag}`)
  await page.getByTestId('pdc-date').fill(todayStr())
  await shot(page, '425-cheque-issue-form')
  await page.getByTestId('pdc-save').click()
  await okToast(page, /Cheque PDC-\S+ issued\. The bills are settled/)
  expect(Number((await apiGet<{ id: string; outstanding: string }[]>(page, '/purchase-bills')).find(x => x.id === b1.id)!.outstanding)).toBe(0)
  await page.getByTestId('pdc-clear').click()
  await okToast(page, /paid by the bank/)
  await expect(page.getByTestId('pdc-clear')).toHaveCount(0)
  await expect(page.getByTestId('pdc-cancel')).toHaveCount(0)
  expect((await pdcOf(page, `5${tag}`)).status).toBe('Cleared')
  // a second bill paid by cheque, then the cheque is stopped
  const b2 = await apiPost<{ id: string }>(page, '/purchase-bills', { supplierId: s.id, supplierInvoiceNo: `GL-${tag}-2`, branchId: 'BR-DXB', lines: [{ account: '6100', description: 'Warehouse rent', unitPrice: '500' }] })
  await closeAll(page)
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('pdc-new-out').click()
  await page.getByTestId('pdc-party').selectOption({ label: sup })
  await page.getByTestId('pdc-no').fill(`6${tag}`)
  await page.getByTestId('pdc-save').click()
  await okToast(page, /issued/)
  await page.getByTestId('pdc-reason').fill('Replaced by a bank transfer')
  await page.getByTestId('pdc-cancel').click()
  await okToast(page, /cancelled\. The bills are open again/)
  await expect(page.getByTestId('pdc-cancel')).toHaveCount(0)
  await shot(page, '426-cheque-issued-stopped')
  expect(Number((await apiGet<{ id: string; outstanding: string }[]>(page, '/purchase-bills')).find(x => x.id === b2.id)!.outstanding)).toBe(525)
  // the sales role: no cheque buttons, and the server refuses a cheque anyway
  await signIn(page, 'aisha')
  await page.goto('/#/finance/cheques')
  await expect(page.getByTestId('pdc-new-in')).toHaveCount(0)
  await shot(page, '427-sales-no-cheque-buttons')
  expect((await page.request.post('/api/pdcs/issue', { data: { supplierId: s.id, chequeNo: `7${tag}`, chequeDate: todayStr(), amount: '10' } })).status()).toBe(403)
})

test('bank reconciliation: Finance enters the statement balance and ticks entries off until it reconciles; it stays after a reload; the storekeeper cannot change it', async ({ page }) => {
  await signIn(page, 'arjun')
  // money out of the bank: a supplier paid in advance, so there is a book entry to clear even on fresh books
  await apiPost(page, '/supplier-payments', { supplierId: 's3', bankAccount: '1110', amount: '350', branchId: 'BR-DXB' })
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.goto('/#/finance/bank')
  await page.getByTestId('bank-1110').click()
  const first = page.locator('[data-testid^="clr-"]').first()
  await expect(first).toBeVisible()
  const testid = await first.getAttribute('data-testid')
  // one entry: tick it, then make the statement balance equal what is ticked
  await first.click()
  await expect(page.locator(`[data-testid="${testid}"]`)).toHaveCount(0) // moved out of "not yet cleared"
  const rec = (await apiGet<{ account: string; cleared: string[] }[]>(page, '/bank-recs')).find(r => r.account === '1110')!
  expect(rec.cleared.length).toBeGreaterThan(0)
  const cleared = await page.locator('.rec-grid div').nth(1).locator('b').innerText()
  const amount = Number(cleared.replace(/[^0-9.]/g, '')) * (/[-\u2212(]/.test(cleared) ? -1 : 1)
  await page.getByTestId('stmt-balance').fill(String(amount))
  await page.getByTestId('stmt-balance').blur()
  // since 26 Dec an account below zero in the books is not plainly "Reconciled", even when the ticked entries match
  const book = await page.locator('.rec-grid div').nth(0).locator('b').innerText()
  const agreed = /[-\u2212(]\s*[\d.,]*[1-9]/.test(book) ? 'Matched, but below zero' : 'Reconciled'
  await expect(page.getByTestId('rec-diff')).toContainText(agreed)
  await shot(page, '428-bank-reconciled')
  await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.goto('/#/finance/bank')
  await expect(page.getByTestId('rec-diff')).toContainText(agreed)
  const saved = (await apiGet<{ account: string; statementBalance: string }[]>(page, '/bank-recs')).find(r => r.account === '1110')!
  expect(Number(saved.statementBalance)).toBe(amount)
  // the storekeeper: no finance rights, the server refuses
  await signIn(page, 'yousuf')
  expect((await page.request.put('/api/bank-recs/1110', { data: { statementDate: todayStr(), statementBalance: '1' } })).status()).toBe(403)
})

test('VAT 201: Finance files the last finished quarter (once; the period then locks VAT documents) and pays the VAT due to the FTA; the button goes after each step', async ({ page }) => {
  // the last finished quarter gets a sale and a purchase, so there is VAT to pay
  const t = todayStr(), q = Math.floor((Number(t.slice(5, 7)) - 1) / 3), pq = (q + 3) % 4, py = Number(t.slice(0, 4)) - (q === 0 ? 1 : 0)
  const mid = `${py}-${String(pq * 3 + 2).padStart(2, '0')}-15`
  await signIn(page, 'layla')
  // a customer of its own: an unpaid sale back in the last quarter would rate the sample customer a poor payer and stop
  // later specs selling to it on credit
  const qc = await apiPost<{ id: string }>(page, '/customers', { name: `VAT Quarter Buyer ${Date.now() % 100000}`, city: 'Dubai', country: 'AE', vatTreatment: 'standard' })
  await apiPost(page, '/sales-invoices', { customerId: qc.id, wh: 'WH-DXB-MAIN', date: mid, lines: [{ sku: 'LED-12', qty: 3 }] })
  await apiPost(page, '/purchase-bills', { supplierId: 's4', supplierInvoiceNo: `VATQ-${Date.now() % 100000}`, branchId: 'BR-DXB', date: mid, lines: [{ account: '6100', description: 'Warehouse rent', unitPrice: '100' }] })
  await signIn(page, 'arjun')
  await page.goto('/#/finance/vat')
  await expect(page.getByTestId('vat-period').locator('option')).toHaveCount(4)
  const opts = await page.getByTestId('vat-period').locator('option').all()
  await page.getByTestId('vat-period').selectOption(await opts[1]!.getAttribute('value') ?? '')
  await expect(page.getByTestId('vat-file')).toBeEnabled()
  await shot(page, '429-vat-return-before-filing')
  await page.getByTestId('vat-file').click()
  await okToast(page, /filed\. The period is locked/)
  await expect(page.getByTestId('vat-file')).toHaveCount(0)
  await expect(page.getByTestId('vat-locked')).toBeVisible()
  const vr = (await apiGet<{ id: string; payable: string; paidOn: string | null }[]>(page, '/vat-returns'))[0]!
  expect(vr).toBeTruthy()
  expect(Number(vr.payable)).toBeGreaterThan(0)
  {
    await page.getByTestId('vat-pay').click()
    await okToast(page, /paid to the FTA/)
    await expect(page.getByTestId('vat-pay')).toHaveCount(0)
    expect((await apiGet<{ paidOn: string | null }[]>(page, '/vat-returns'))[0]!.paidOn).toBeTruthy()
  }
  await shot(page, '430-vat-return-filed-paid')
  // filing the same quarter again is refused by the server
  const pid = (await opts[1]!.getAttribute('value'))!
  const again = await page.request.post('/api/vat-returns', { data: { periodId: pid, label: 'again', from: `${py}-${String(pq * 3 + 1).padStart(2, '0')}-01`, to: mid } })
  expect(again.status()).toBe(409)
  // and the period is locked for VAT documents
  await signIn(page, 'layla')
  expect((await page.request.post('/api/sales-invoices', { data: { customerId: qc.id, wh: 'WH-DXB-MAIN', date: mid, lines: [{ sku: 'LED-12', qty: 1 }] } })).status()).not.toBe(200)
})
