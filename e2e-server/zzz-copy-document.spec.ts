import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { KPW, get, list, openRow, post, ready, signIn, today, uniq, type Row } from './acceptance-helpers'

/* Client, 28 Dec: "copy and create option in each document". Copy stands in one place on every saved document and opens the
   New form of the same kind filled in from it. Save keeps a draft of its own; the old document does not change. Each kind is
   made, copied, saved and submitted by the role that enters it. Screenshots to ACC_SHOTS. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ timeout: 240_000 })
const WH = 'WH-DXB-MAIN', n = uniq(), day = (k: number) => new Date(Date.now() + 4 * 3600000 + k * 864e5).toISOString().slice(0, 10)
const PHONE = { width: 390, height: 844 }, DESK = { width: 1440, height: 900 }
const SHOTS = process.env.ACC_SHOTS
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(350); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const pic = async (page: Page, name: string) => {
  await shot(page, `desktop-${name}`)
  await page.setViewportSize(PHONE); await page.locator('.drawer-body, .drawer-side').last().evaluate(e => e.scrollTo(0, 0)).catch(() => {})
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${name}: wider than the phone`).toBeLessThanOrEqual(0)
  await shot(page, `phone-${name}`); await page.setViewportSize(DESK)
}
const open = async (page: Page, spec: object) => { await page.goto(`/?panel=${encodeURIComponent(JSON.stringify(spec))}`); await ready(page); await expect(page.locator('.drawer-head').last()).toBeVisible() }
const copy = (page: Page) => page.locator('.drawer-head').last().getByTestId('doc-copy')
const enter = async (page: Page, who: string, pw?: string) => { await signIn(page, who, pw); await page.evaluate(() => localStorage.setItem('profix.e2e.openAfterSave', '1')) }
/** Copy, see where it came from, fill in what a copy leaves to the user, Save; answers what Save sent. */
async function copyAndSave(page: Page, name: string, no: string, fill?: () => Promise<void>, left?: RegExp) {
  await expect(copy(page), `${name}: no Copy`).toHaveCount(1); await pic(page, `${name}-1-saved`)
  await copy(page).click()
  const from = page.getByTestId('copied-from'); await expect(from).toContainText(no)
  if (left) await expect(page.getByTestId('copied-left')).toContainText(left); else await expect(page.getByTestId('copied-left')).toHaveCount(0)
  await fill?.(); await from.scrollIntoViewIfNeeded(); await pic(page, `${name}-2-copy`)
  const sent = page.waitForRequest(r => r.method() === 'POST' && /\/api\/(posting-drafts|sales-orders|quotations|enquiries|purchase-orders|material-requests|rfqs|transfers|transfers\/request)$/.test(new URL(r.url()).pathname))
  await page.locator('.drawer-foot .btn-primary').last().click()
  // the usual question before stock already on order or in another store is ordered again
  if (name.startsWith('purchase-order')) await page.getByTestId('buy-confirm-issue').click({ timeout: 4000 }).catch(() => {})
  const body = (await sent).postDataJSON() as Row
  await expect(from).toHaveCount(0)
  await pic(page, `${name}-3-new-draft`)
  return (body.payload ?? body) as Row
}
const submitted = async (page: Page, name: string) => { await page.getByTestId('pdraft-submit').click(); await expect(page.getByTestId('pdraft-view')).toHaveCount(0); await expect(page.locator('.toast').last()).not.toContainText(/cannot|failed/i); await shot(page, `desktop-${name}-4-submitted`) }
const nums = (ls: Row[]) => ls.map(l => [l.sku, Number(l.qty), Number(l.unitPrice ?? l.unitCost ?? 0)])

/** Sharjah's storekeeper: works in one branch only. */
const SHJ = `keeper.shj.${n}@marwacoast.example`
async function makeStoreman(page: Page) {
  const start = 'Temp-pass-2026', u = await page.request.post('/api/users', { data: { email: SHJ, name: 'Sharjah Storekeeper', roleId: 'warehouse', branches: ['BR-SHJ'], password: start } }); expect(u.status(), await u.text()).toBe(200)
  await page.context().clearCookies(); await page.request.post('/api/auth/login', { data: { email: SHJ, password: start } })
  expect((await page.request.post('/api/auth/change-password', { data: { current: start, next: KPW } })).status()).toBe(200)
}
test.beforeEach(() => forgetBranches())

test('Sales: enquiry, quotation, sales order, invoice and delivery note', async ({ page }) => {
  await enter(page, 'layla'); const c = await post(page, '/customers', { name: `Copy Trading ${n}`, phone: '+971501112233', city: 'Dubai', creditDays: 30, creditLimit: '50000' })
  const svc = `SVC-COPY-${n}`; await post(page, '/items', { brand: 'Generic', sku: svc, name: 'Installation', uom: 'PCS', kind: 'service' })
  const lines = [{ sku: 'LED-12', qty: '3', unitPrice: '41.5' }, { sku: svc, qty: '1.5', unitPrice: '80' }]
  await enter(page, 'aisha')
  const e = await post(page, '/enquiries', { customerId: c.id, source: 'Email', subject: 'Lobby lights', wh: WH, lines: [{ sku: 'LED-12', qty: '4' }] })
  await open(page, { kind: 'enquiry', id: e.id }); let b = await copyAndSave(page, 'enquiry', e.docNo)
  expect([b.customerId, b.subject, nums(b.lines)[0]!.slice(0, 2)]).toEqual([c.id, 'Lobby lights', ['LED-12', 4]])
  const q = await post(page, '/quotations', { customerId: c.id, branchId: 'BR-DXB', wh: WH, lines, docDiscount: '10' })
  await open(page, { kind: 'quote', id: q.id }); b = await copyAndSave(page, 'quotation', q.docNo)
  expect([b.customerId, nums(b.lines), Number(b.docDiscount)]).toEqual([c.id, nums(lines), 10])
  const so = await post(page, '/sales-orders', { customerId: c.id, wh: WH, lines, customerRef: `LPO-${n}` })
  await open(page, { kind: 'so', id: so.id }); b = await copyAndSave(page, 'sales-order', so.docNo)
  expect([b.customerId, nums(b.lines), JSON.stringify(b).includes(`LPO-${n}`)]).toEqual([c.id, nums(lines), false])
  await enter(page, 'layla')
  const inv = await post(page, '/sales-invoices', { date: today(), customerId: c.id, wh: WH, deliver: true, lines })
  await enter(page, 'aisha')
  await open(page, { kind: 'invoice', id: inv.id }); b = await copyAndSave(page, 'invoice', inv.docNo)
  expect([b.customerId, nums(b.lines)]).toEqual([c.id, nums(lines)])
  // the draft it made can be copied too, before it is submitted
  await expect(copy(page)).toHaveCount(1); await submitted(page, 'invoice')
  await enter(page, 'layla'); const dn = await post(page, '/delivery-notes', { customerId: c.id, wh: WH, date: today(), vehicle: 'DXB 4411', customerRef: `LPO-${n}`, lines: [{ sku: 'LED-12', qty: '2', unitPrice: '40' }] })
  await openRow(page, '/#/sales/delivery-notes', dn.docNo); b = await copyAndSave(page, 'delivery-note', dn.docNo)
  expect([b.customerId, nums(b.lines)]).toEqual([c.id, [['LED-12', 2, 40]]]); await submitted(page, 'delivery-note')
})

test('Buying: request, RFQ, purchase order, goods receipt and purchase return', async ({ page }) => {
  await enter(page, 'layla')
  const s = await post(page, '/suppliers', { name: `Copy Supply ${n}`, phone: '+971501112234', city: 'Dubai', creditDays: 30, creditLimit: '0' })
  const mr = await post(page, '/material-requests', { wh: WH, neededBy: day(3), purpose: 'Counter stock', lines: [{ sku: 'LED-12', qty: 7 }], draft: true })
  await open(page, { kind: 'mr', id: mr.id }); let b = await copyAndSave(page, 'material-request', mr.docNo)
  expect([b.wh, b.purpose, nums(b.lines)[0]!.slice(0, 2)]).toEqual([WH, 'Counter stock', ['LED-12', 7]])
  const rfq = await post(page, '/rfqs', { wh: WH, supplierIds: ['s2', 's3'], lines: [{ sku: 'LED-12', qty: 5 }], draft: true })
  await open(page, { kind: 'rfq', id: rfq.id }); b = await copyAndSave(page, 'rfq', rfq.docNo)
  expect([b.supplierIds, nums(b.lines)[0]!.slice(0, 2)]).toEqual([['s2', 's3'], ['LED-12', 5]])
  const po = await post(page, '/purchase-orders', { supplierId: s.id, wh: WH, lines: [{ sku: 'LED-12', qty: 12, unitPrice: '7.25' }] })
  await open(page, { kind: 'po', id: po.id }); b = await copyAndSave(page, 'purchase-order', po.docNo)
  expect([b.supplierId, nums(b.lines)]).toEqual([s.id, [['LED-12', 12, 7.25]]])
  const g = await post(page, '/goods-receipts', { supplierId: s.id, wh: WH, deliveryNote: `SDN-${n}`, lines: [{ sku: 'LED-12', qty: 20, unitCost: '7.5' }] })
  await open(page, { kind: 'grn', id: g.id }); b = await copyAndSave(page, 'goods-receipt', g.docNo)
  expect([b.supplierId, nums(b.lines), JSON.stringify(b).includes(`SDN-${n}`)]).toEqual([s.id, [['LED-12', 20, 7.5]], false]); await submitted(page, 'goods-receipt')
  const r = await post(page, '/purchase-returns', { supplierId: s.id, wh: WH, reason: 'Damaged boxes', lines: [{ sku: 'LED-12', qty: 2, unitPrice: '7.5' }] })
  await open(page, { kind: 'prn', id: r.id }); b = await copyAndSave(page, 'purchase-return', r.docNo)
  expect([b.supplierId, b.reason, nums(b.lines)]).toEqual([s.id, 'Damaged boxes', [['LED-12', 2, 7.5]]]); await submitted(page, 'purchase-return')
})

test('Finance: bill, expense bill, credit note, receipt, payment, cheque and journal', async ({ page }) => {
  await enter(page, 'layla')
  const s = await post(page, '/suppliers', { name: `Copy Bills ${n}`, phone: '+971501112235', city: 'Dubai', creditDays: 30, creditLimit: '0' }), c = await post(page, '/customers', { name: `Copy Pays ${n}`, phone: '+971501112236', city: 'Dubai', creditDays: 30, creditLimit: '50000' })
  const inv = await post(page, '/sales-invoices', { date: today(), customerId: c.id, wh: WH, deliver: true, lines: [{ sku: 'LED-12', qty: 10, unitPrice: '40' }] })
  await enter(page, 'arjun')
  const bill = await post(page, '/purchase-bills', { supplierId: s.id, supplierInvoiceNo: `INV-${n}`, wh: WH, lines: [{ sku: 'LED-12', qty: 10, unitPrice: '7.50' }] })
  await open(page, { kind: 'bill', id: bill.id }); let b = await copyAndSave(page, 'bill', bill.docNo, () => page.getByTestId('bill-ref').fill(`NEW-${n}`))
  expect([b.supplierId, b.supplierInvoiceNo, b.wh, nums(b.lines)]).toEqual([s.id, `NEW-${n}`, WH, [['LED-12', 10, 7.5]]]); await submitted(page, 'bill')
  const cn = await post(page, '/credit-notes', { customerId: c.id, wh: WH, reason: 'Surplus', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '40', returnQty: 1 }] })
  await open(page, { kind: 'srn', id: cn.id }); b = await copyAndSave(page, 'sales-return', cn.docNo)
  expect([b.customerId, b.reason, nums(b.lines)]).toEqual([c.id, 'Surplus', [['LED-12', 1, 40]]]); await submitted(page, 'sales-return')
  const rc = await post(page, '/customer-receipts', { customerId: c.id, bankAccount: '1110', amount: '50', reference: `TT${n}`, allocations: [{ invoiceId: inv.id, amount: '50' }] })
  await open(page, { kind: 'payment', id: rc.id }); b = await copyAndSave(page, 'receipt', rc.docNo)
  expect([b.customerId, Number(b.amount), JSON.stringify(b).includes(`TT${n}`)]).toEqual([c.id, 50, false]); await submitted(page, 'receipt')
  const sp = await post(page, '/supplier-payments', { supplierId: s.id, date: today(), bankAccount: '1110', amount: '20', allocations: [{ billId: bill.id, amount: '20' }] })
  await open(page, { kind: 'payment', id: sp.id }); b = await copyAndSave(page, 'supplier-payment', sp.docNo, async () => { const od = page.getByText('Pay it anyway: the account goes overdrawn'); if (await od.isVisible()) await od.click() })
  expect([b.supplierId, Number(b.amount)]).toEqual([s.id, 20]); await submitted(page, 'supplier-payment')
  const ch = await post(page, '/pdcs/receive', { customerId: c.id, chequeNo: `4${n}`.slice(0, 6), bankName: 'Emirates NBD', chequeDate: day(30), amount: '60', invoiceIds: [inv.id] })
  await open(page, { kind: 'pdc', id: ch.id }); b = await copyAndSave(page, 'cheque', ch.docNo, async () => { await page.getByTestId('pdc-no').fill(`5${n}`.slice(0, 6)) })
  expect([b.customerId, b.bankName, Number(b.amount)]).toEqual([c.id, 'Emirates NBD', 60]); await submitted(page, 'cheque')
  const j = await post(page, '/journals', { narration: `Repairs ${n}`, branchId: 'BR-DXB', date: today(), lines: [{ account: '6300', debit: '100', taxCode: 'SR', narration: 'Glass' }, { account: '1110', credit: '105' }] })
  await open(page, { kind: 'journal', id: j.id }); b = await copyAndSave(page, 'journal', j.docNo)
  expect((b.lines as Row[]).map(l => [l.account, Number(l.debit ?? 0), Number(l.credit ?? 0), l.taxCode ?? null])).toEqual([['6300', 100, 0, 'SR'], ['1110', 0, 105, null]]); await submitted(page, 'journal')
  // the entry an invoice posted is the system's own: no Copy
  const auto = (await list(page, '/journals?limit=500')).find(x => x.sourceType && x.sourceType !== 'manual')!
  await open(page, { kind: 'journal', id: auto.docNo }); await expect(copy(page)).toHaveCount(0); await shot(page, 'desktop-automatic-journal-no-copy')
})

test('Stock and staff: transfer, transfer request, landed cost and expense claim', async ({ page }) => {
  await enter(page, 'layla')
  const t = await post(page, '/transfers', { fromWh: WH, toWh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 3 }] })
  await open(page, { kind: 'transfer', id: t.id }); let b = await copyAndSave(page, 'transfer', t.docNo)
  expect([b.fromWh, b.toWh, nums(b.lines)[0]!.slice(0, 2)]).toEqual([WH, 'WH-SHJ', ['LED-12', 3]])
  const q = await post(page, '/transfers/request', { fromWh: 'WH-SHJ', toWh: WH, reason: 'Site order', lines: [{ sku: 'LED-12', qty: 6 }] })
  await open(page, { kind: 'transfer', id: q.id }); b = await copyAndSave(page, 'transfer-request', q.docNo)
  expect([b.fromWh, b.toWh, b.reason, nums(b.lines)[0]!.slice(0, 2)]).toEqual(['WH-SHJ', WH, 'Site order', ['LED-12', 6]])
  const g = await post(page, '/goods-receipts', { supplierId: 's4', wh: WH, deliveryNote: `L-${n}`, lines: [{ sku: 'LED-12', qty: 10, unitCost: '7' }] })
  const g2 = await post(page, '/goods-receipts', { supplierId: 's4', wh: WH, deliveryNote: `L2-${n}`, lines: [{ sku: 'LED-12', qty: 10, unitCost: '7' }] })
  const l = await post(page, '/landed-costs', { receiptId: g.id, supplierId: 's3', supplierInvoiceNo: `FR-${n}`, date: today(), charges: [{ label: 'Freight', amount: '50' }] })
  await open(page, { kind: 'lcv', id: l.id })
  b = await copyAndSave(page, 'landed-cost', l.docNo, async () => { await page.getByTestId('lcv-receipt').selectOption(g2.docNo); await page.getByTestId('lcv-ref').fill(`FR2-${n}`) }, /goods receipt/)
  expect([b.receiptId, b.charges[0].supplierId ?? b.supplierId, Number(b.charges[0].amount)]).toEqual([g2.id, 's3', 50]); await submitted(page, 'landed-cost')
  await enter(page, 'mariam')
  const x0 = await post(page, '/expense-claims', { empId: 'e5', lines: [{ account: '6200', description: 'Taxi to customs', amount: '85', withVat: true }] }), x = { ...x0, docNo: x0.no ?? x0.docNo } as Row
  await open(page, { kind: 'claim', id: x.id }); b = await copyAndSave(page, 'expense-claim', x.docNo)
  expect([b.empId, b.lines[0].account, Number(b.lines[0].amount), b.lines[0].withVat]).toEqual(['e5', '6200', 85, true]); await submitted(page, 'expense-claim')
})

test('Copy shows only to a role that can save the copy, and leaves out what can no longer be used', async ({ page }) => {
  await enter(page, 'layla')
  const c = await post(page, '/customers', { name: `Copy Roles ${n}`, phone: '+971501112237', city: 'Dubai', creditDays: 30, creditLimit: '50000' })
  const old = `OLD-${n}`; await post(page, '/items', { brand: 'Generic', sku: old, name: 'Discontinued lamp', uom: 'PCS' })
  const so = await post(page, '/sales-orders', { customerId: c.id, wh: WH, lines: [{ sku: 'LED-12', qty: '2', unitPrice: '40' }, { sku: old, qty: '1', unitPrice: '10' }] })
  const it = await get(page, `/items/${old}`), off = await page.request.put(`/api/items/${old}`, { data: { ...it, active: false } }); expect(off.status(), await off.text()).toBe(200)
  await open(page, { kind: 'so', id: so.id }); await copy(page).click()
  await expect(page.getByTestId('copied-left')).toContainText(`${old} is no longer in use`); await pic(page, 'left-out-item')
  for (const [who, sees] of [['aisha', 1], ['arjun', 0], ['yousuf', 0]] as const) {
    await enter(page, who); await open(page, { kind: 'so', id: so.id }).catch(() => {})
    const count = await copy(page).count(); expect(count, who).toBe(sees); await shot(page, `desktop-role-${who}`)
  }
})

test('Another branch, a foreign currency, an order part delivered: what the copy takes over', async ({ page }) => {
  await enter(page, 'layla')
  const c = await post(page, '/customers', { name: `Copy Parts ${n}`, phone: '+971501112238', city: 'Dubai', creditDays: 30, creditLimit: '50000' })
  const s = await post(page, '/suppliers', { name: `Copy Import ${n}`, phone: '+971501112239', city: 'Dubai', creditDays: 30, creditLimit: '0', currency: 'USD' })
  // an order in dollars, with a discount on a line and on the whole order
  const po = await post(page, '/purchase-orders', { supplierId: s.id, wh: WH, lines: [{ sku: 'LED-12', qty: 12, unitPrice: '36.725', discountPct: '10' }], docDiscount: '36.73', fx: { currency: 'USD', rate: '3.6725' } })
  await open(page, { kind: 'po', id: po.id }); let b = await copyAndSave(page, 'purchase-order-usd', po.docNo)
  expect([b.fx?.currency, nums(b.lines), Number(b.lines[0].discountPct), Math.abs(Number(b.docDiscount) - 36.73) < 0.02]).toEqual(['USD', [['LED-12', 12, 36.725]], 10, true])
  // an invoice for part of an order: the copy is of what was invoiced, tied to no order, and the order keeps its open quantity
  const so = await post(page, '/sales-orders', { customerId: c.id, wh: WH, lines: [{ sku: 'LED-12', qty: '10', unitPrice: '40' }] }); await post(page, `/sales-orders/${so.id}/confirm`)
  const line = (await get(page, `/sales-orders/${so.id}`)).lines[0]
  const inv = await post(page, `/sales-orders/${so.id}/invoice`, { date: today(), deliver: true, lines: [{ lineNo: line.lineNo, qty: '4' }] }), invNo = inv.docNo ?? inv.invoice?.docNo
  await open(page, { kind: 'invoice', id: inv.id ?? inv.invoice.id }); b = await copyAndSave(page, 'invoice-from-order', invNo)
  expect([nums(b.lines), JSON.stringify(b).includes(so.id)]).toEqual([[['LED-12', 4, 40]], false]); await submitted(page, 'invoice-from-order')
  expect(Number((await get(page, `/sales-orders/${so.id}`)).lines[0].invoiced ?? 4)).toBe(4)
  // Sharjah's storekeeper copies an issue in their own store, and a transfer that started in Dubai opens without Dubai's store
  await makeStoreman(page); await enter(page, SHJ, KPW)
  const e = await post(page, '/adjustments', { wh: 'WH-SHJ', purpose: 'issue', reason: 'other', account: '5100', notes: 'Shop fittings', lines: [{ sku: 'LED-12', qty: '-2' }] })
  await open(page, { kind: 'ste', id: e.id }); b = await copyAndSave(page, 'stock-issue-sharjah', e.docNo)
  expect([b.wh, b.notes]).toEqual(['WH-SHJ', 'Shop fittings']); await submitted(page, 'stock-issue-sharjah')
  await enter(page, 'layla'); const t = await post(page, '/transfers', { fromWh: WH, toWh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 3 }] }); await post(page, `/transfers/${t.id}/dispatch`)
  await enter(page, SHJ, KPW); await open(page, { kind: 'transfer', id: t.id }); await copy(page).click()
  await expect(page.getByTestId('copied-left')).toContainText('is not one of yours'); await pic(page, 'transfer-from-another-branch')
})

test('A draft can be copied before it is submitted; the copy in Arabic', async ({ page }) => {
  await enter(page, 'arjun')
  const j = await post(page, '/journals', { narration: `Arabic ${n}`, branchId: 'BR-DXB', date: today(), lines: [{ account: '6200', debit: '10' }, { account: '1110', credit: '10' }] })
  await open(page, { kind: 'journal', id: j.id }); await copyAndSave(page, 'journal-again', j.docNo)
  const no = /DRF-\d{4}-\d+/.exec(await page.locator('.drawer-head').last().innerText())![0]
  await copy(page).click(); await expect(page.getByTestId('copied-from')).toContainText(no); await pic(page, 'copy-of-a-draft')
  await page.getByTestId('jv-save').click(); await expect(page.getByTestId('copied-from')).toHaveCount(0)
  // the saved copy takes a moment to open in place of the form
  await expect.poll(async () => { const now = /DRF-\d{4}-\d+/.exec(await page.locator('.drawer-head').last().innerText())?.[0]; return !!now && now !== no }).toBe(true)
  await page.evaluate(() => { const k = Object.keys(localStorage).find(x => /prefs/.test(x)); if (k) localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k)!), lang: 'ar' })) })
  await open(page, { kind: 'journal', id: j.id }); if (await page.locator('html').getAttribute('dir') !== 'rtl') { await page.keyboard.press('Escape'); await page.getByRole('button', { name: 'Switch to Arabic' }).click(); await open(page, { kind: 'journal', id: j.id }) }
  await expect(copy(page)).toHaveText('نسخ'); await pic(page, 'arabic-saved'); await copy(page).click(); await expect(page.getByTestId('copied-from')).toContainText('منسوخ من'); await pic(page, 'arabic-copy')
})
