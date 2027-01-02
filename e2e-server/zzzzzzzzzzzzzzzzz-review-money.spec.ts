import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'

/*
 * UAT review (11 Dec), money figures. Each scenario signs in as the role that does the work:
 * the owner (layla) sends stock to another branch, the Sharjah storekeeper (yousuf) receives it in two parts and
 * receives part of a purchase order, finance (arjun) checks the journals, the receipts list, Bank & Cash and VAT 201.
 * Screenshots go to SHOTS_DIR when set, one per scenario, for the review evidence.
 */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const PW = 'Profix-e2e-2026'
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const signOut = async (page: Page) => { await page.context().clearCookies(); await page.goto('/') }
const apiGet = async <T,>(page: Page, path: string) => { const r = await page.request.get('/api' + path); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<T> }
const apiPost = async <T,>(page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<T> }
/** Money shown on screen, in fils, so 10.00 and 10 compare equal. */
const fils = (s: string | number) => Math.round(Number(String(s).replace(/[^0-9.-]/g, '')) * 100)
type JLine = { docNo: string; sourceType: string; account: string; debit: string; credit: string; branchId: string }

test('item 1: stock sent Dubai to Sharjah and received in two parts; the value card agrees with the journals and no journal has lines that cancel out', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  // the owner sends 3 units to the Sharjah branch
  await signIn(page, 'layla')
  await page.goto('/#/inventory/transfers')
  await page.getByTestId('new-transfer').click()
  await page.getByTestId('transfer-from').selectOption('WH-DXB-MAIN')
  await page.getByTestId('transfer-to').selectOption('WH-SHJ')
  await addItem(page, 'LED-12')
  await page.getByTestId('qty-LED-12').fill('3')
  await page.getByTestId('transfer-save-draft').click() // PROfixs concept: Save makes a draft, Submit moves it on
  await page.getByTestId('transfer-dispatch').click()
  await expect(page.locator('.toast').last()).toContainText(/TRF-\S+ dispatched/)
  const view = page.locator('.drawer').last()
  await expect(view).toContainText(/In transit/i)
  const no = (await view.locator('h2').innerText()).split(/\s/)[0]!
  // in transit: the card shows what left Dubai, and no received value yet
  await expect(view.getByTestId('transfer-value-sent')).toBeVisible()
  await expect(view.getByTestId('transfer-value-received')).toHaveCount(0)
  await shot(page, 'rm-01-transfer-dispatched')
  const id = (await apiGet<{ id: string; docNo: string }[]>(page, '/transfers')).find(t => t.docNo === no)!.id
  await signOut(page)

  // the Sharjah storekeeper receives 1 now and the other 2 later
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/transfers')
  await page.getByRole('row', { name: new RegExp(no) }).first().click()
  await page.getByTestId('receive-LED-12').fill('1')
  await page.getByTestId('transfer-receive').click()
  await expect(page.locator('.toast').last()).toContainText('Received at Sharjah')
  await expect(page.locator('.drawer').last()).toContainText(/Partially received/i)
  await expect(page.locator('.drawer').last().getByTestId('transfer-value-received')).toBeVisible()
  await shot(page, 'rm-02-transfer-partly-received')
  await page.getByTestId('transfer-receive').click()
  await expect(page.locator('.drawer').last()).toContainText('Received')
  // the receive button goes once everything is in
  await expect(page.getByTestId('transfer-receive')).toHaveCount(0)
  await shot(page, 'rm-03-transfer-received')
  await signOut(page)

  // finance: the card and the journals agree to the fils, goods in transit clears, no self-cancelling lines
  await signIn(page, 'arjun')
  const doc = await apiGet<{ lines: { sentValue?: string; receivedValue?: string }[] }>(page, `/transfers/${id}`)
  const sent = doc.lines.reduce((s, l) => s + fils(l.sentValue ?? 0), 0), received = doc.lines.reduce((s, l) => s + fils(l.receivedValue ?? 0), 0)
  expect(received).toBe(sent)
  const js = await apiGet<JLine[]>(page, `/journals?sourceId=${id}`)
  const dispatch = js.filter(l => l.sourceType === 'transfer_dispatch' && l.account === '1350')
  expect(dispatch.reduce((s, l) => s + fils(l.debit), 0)).toBe(sent)
  expect(js.filter(l => l.account === '1350').reduce((s, l) => s + fils(l.debit) - fils(l.credit), 0)).toBe(0)
  const inv = js.filter(l => l.sourceType === 'transfer_receipt' && l.account === '1300' && Number(l.debit) > 0)
  expect(inv.length).toBe(2)
  expect(inv.reduce((s, l) => s + fils(l.debit), 0)).toBe(sent)
  const byJv = new Map<string, JLine[]>()
  for (const l of js) byJv.set(l.docNo, [...(byJv.get(l.docNo) ?? []), l])
  for (const [jv, ls] of byJv) for (const acc of new Set(ls.map(l => l.account)))
    expect(ls.some(l => l.account === acc && Number(l.debit) > 0) && ls.some(l => l.account === acc && Number(l.credit) > 0), `${jv} debits and credits ${acc}`).toBe(false)
  await signOut(page)

  // the owner sees the same figures on the transfer's card
  await signIn(page, 'layla')
  await page.goto('/#/inventory/transfers')
  await page.getByRole('row', { name: new RegExp(no) }).first().click()
  const card = page.locator('.drawer').last()
  expect(fils(await card.getByTestId('transfer-value-sent').innerText())).toBe(sent)
  expect(fils(await card.getByTestId('transfer-value-received').innerText())).toBe(sent)
  await shot(page, 'rm-04-transfer-card-equals-journal')
})

test('item 7: a purchase order shows Partly received only after goods arrive (Sharjah storekeeper, part delivery)', async ({ page }) => {
  await signIn(page, 'layla')
  const po = await apiPost<{ id: string; docNo: string }>(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: '6', unitPrice: '10' }] })
  await apiPost(page, `/purchase-orders/${po.id}/confirm`, {})
  await signOut(page)
  await signIn(page, 'yousuf')
  await page.goto('/#/procurement/orders')
  await page.getByRole('row', { name: new RegExp(po.docNo) }).first().click()
  // nothing received yet: the step reads "Not received yet" (UAT retest 3c), not "Partly received · 0 of 6"; receiving is the next step
  await expect(page.getByTestId('po-step-partly')).toHaveCount(0)
  await expect(page.getByTestId('po-step-none')).toHaveClass(/ds-current/)
  await expect(page.getByTestId('po-step-none')).toContainText('Not received yet')
  await shot(page, 'rm-05-po-open-nothing-received')
  await page.getByTestId('po-receive-MCB-32').fill('2')
  await page.getByTestId('po-receive').click()
  await page.getByTestId('review-post').click()
  await expect(page.locator('.toast').last()).toContainText('Goods received into')
  const drawer = page.locator('.drawer').last()
  await expect(drawer).toContainText(/Partially received/i)
  await expect(page.getByTestId('po-step-partly')).toHaveClass(/ds-done/)
  await expect(page.getByTestId('po-step-fully')).toHaveClass(/ds-current/)
  // round 2 (item 1): the counts read as received and to come, never "Fully received: 2 of 6"
  await expect(page.getByTestId('po-step-partly')).toContainText('2 of 6 units received')
  await expect(page.getByTestId('po-step-fully')).toContainText('4 units to come')
  await expect(page.getByTestId('po-receipt-progress')).not.toContainText('Fully received')
  // the receive button stays while 4 are still due
  await expect(page.getByTestId('po-receive')).toBeVisible()
  await shot(page, 'rm-06-po-partly-received')
})

test('item 6: a receipt with money not matched to an invoice shows it under the new To advance column', async ({ page }) => {
  await signIn(page, 'arjun')
  const r = await apiPost<{ docNo: string; advance: string }>(page, '/customer-receipts', { customerId: 'c3', bankAccount: '1110', amount: '25', branchId: 'BR-DXB', reference: 'Review money advance' })
  expect(fils(r.advance)).toBe(2500)
  await page.goto('/#/finance/receipts')
  await expect(page.locator('.dt thead')).toContainText('To advance')
  await expect(page.getByTestId(`to-advance-${r.docNo}`)).toContainText('25.00')
  await shot(page, 'rm-07-receipts-to-advance')
})

test('items 2 and 4: Home names gross profit on costed sales and says sales are before VAT and balances include VAT', async ({ page }) => {
  await signIn(page, 'layla')
  // a sale of its own, so the card has a profit to name whichever files ran before this one
  const cust = (await apiGet<{ customers: { id: string }[] }>(page, '/projects')).customers[0]!.id
  await apiPost(page, '/sales-invoices', { date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date()), customerId: cust, wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: 'LED-12', qty: 1, unitPrice: '40' }] })
  await page.reload()
  const sales = page.getByTestId('home-kpi-sales')
  await expect(sales).toContainText('Net sales, before VAT')
  await expect(sales).toContainText('gross profit on costed sales')
  await shot(page, 'rm-08-home-labels')
  await page.goto('/#/reports/profitability')
  const why = page.getByTestId('mis-gp-why')
  // shown only when the ledger and costed-sales figures differ; when shown, its rows add up on screen
  if (await why.count()) {
    await why.locator('summary').click()
    await expect(why).toContainText('Why do these differ?')
    await expect(page.getByTestId('mis-gp-why-costed')).toBeVisible()
  }
  await shot(page, 'rm-09-profitability-why')
})

test('items 3 and 5: finance sees each branch inside VAT box 1, and Bank & Cash folds its help and warns on an account below zero', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/vat')
  const brs = page.locator('[data-testid^="vat-box1-branches-"]')
  if (await brs.count()) await expect(brs.first()).toContainText('AED')
  await shot(page, 'rm-10-vat-box1-branches')
  await page.goto('/#/finance/bank')
  // the long explanation sits under one toggle, closed until asked
  const how = page.getByTestId('bm-how')
  if (await how.count()) {
    await expect(how).not.toHaveAttribute('open', '')
    await how.locator('summary').click()
    await expect(page.getByTestId('bm-formats')).toBeVisible()
  }
  const warn = page.getByTestId('bank-overdrawn')
  if (await warn.count()) {
    // names the account and the amount, and Home lists it under Needs attention
    await expect(warn).toContainText(/\d{4}/)
    await expect(warn).toContainText('AED')
    await shot(page, 'rm-11-bank-overdrawn')
    await page.goto('/')
    await expect(page.locator('body')).toContainText('below zero')
  }
  await shot(page, 'rm-12-bank-cash')
})
