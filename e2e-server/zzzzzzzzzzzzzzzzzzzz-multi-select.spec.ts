import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

/* BRD v1.2 stream G: multi-select and bulk actions (BR-62, BR-63, BR-65, BR-66), each role on the screens.
   - Draft lines: tick noncontiguous lines of a new purchase order, cancel, remove, totals follow, Undo, select all.
   - Lists: tick rows, the header box and its indeterminate state, Export selected, Delete selected with a server check
     of every record first (draft quotations go, an accepted one is kept with its reason), Keep cancels, per-record outcome.
   - Server: duplicate ids, unknown ids, a role that may not delete, an empty request; nothing posted is ever deleted.
   - Goods receipt: several orders of one supplier with the header box, specific lines only, a part quantity; each order
     keeps the rest open. Runs last. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible()
}
type Row = Record<string, any>
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const indeterminate = (page: Page, testid: string) => page.getByTestId(testid).evaluate((e: HTMLInputElement) => e.indeterminate)

let d1: Row, d2: Row, d3: Row, issued: Row, posted: Row

test('draft lines (finance, new purchase order): tick two lines that are not next to each other, cancel, remove, undo, select all', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/procurement/orders')
  await page.getByRole('button', { name: /New purchase order/ }).first().click()
  const dr = drawer(page)
  await page.getByTestId('po-supplier').selectOption({ label: 'Northgate Switchgear Trading LLC' })
  for (const [sku, qty, cost] of [['SWT-1G', '10', '6'], ['DB-12W', '2', '140'], ['SKT-13A', '20', '8.5'], ['LED-12', '5', '30']] as const) {
    await page.getByTestId('scan-input').fill(sku); await page.getByTestId('scan-input').press('Enter')
    await page.getByTestId(`qty-${sku}`).fill(qty); await page.getByTestId(`amt-${sku}`).fill(cost)
  }
  // 60 + 280 + 170 + 150 = 660
  await expect(dr.locator('.totals').last()).toContainText('660.00')
  // the lines look as before until Select lines is pressed
  await expect(page.getByTestId('line-sel-DB-12W')).toHaveCount(0)
  await page.getByTestId('lines-select').click()
  await expect(page.getByTestId('lines-sel-bar')).toHaveCount(0)
  await page.getByTestId('line-sel-DB-12W').check()
  await page.getByTestId('line-sel-LED-12').check()
  await expect(page.getByTestId('lines-sel-count')).toHaveText('2 lines selected')
  expect(await indeterminate(page, 'lines-sel-all')).toBe(true)
  await shot(page, 'sel-01-po-lines-two-ticked')
  await page.getByTestId('lines-remove-selected').click()
  await expect(page.getByTestId('lines-remove-list')).toContainText('DB-12W')
  await expect(page.getByTestId('lines-remove-list')).toContainText('LED-12')
  await shot(page, 'sel-02-po-lines-confirm-remove')
  // Keep them: nothing changes
  await page.getByTestId('lines-remove-keep').click()
  await expect(page.getByTestId('qty-DB-12W')).toBeVisible()
  await expect(dr.locator('.totals').last()).toContainText('660.00')
  // Remove: only the ticked lines go, the totals follow
  await page.getByTestId('lines-remove-selected').click()
  await page.getByTestId('lines-remove-yes').click()
  await expect(page.getByTestId('qty-DB-12W')).toHaveCount(0)
  await expect(page.getByTestId('qty-LED-12')).toHaveCount(0)
  await expect(page.getByTestId('qty-SWT-1G')).toBeVisible()
  await expect(page.getByTestId('qty-SKT-13A')).toBeVisible()
  await expect(dr.locator('.totals').last()).toContainText('230.00')
  await expect(page.getByTestId('lines-undo-bar')).toContainText('2 lines removed')
  await shot(page, 'sel-03-po-lines-removed-totals-updated')
  // Undo: back in their places with their quantities and prices
  await page.getByTestId('lines-undo').click()
  await expect(dr.locator('.totals').last()).toContainText('660.00')
  const order = await dr.locator('.line-table tbody tr .lc-item b').allInnerTexts()
  expect(order).toEqual(['SWT-1G', 'DB-12W', 'SKT-13A', 'LED-12'])
  await expect(page.getByTestId('qty-DB-12W')).toHaveValue('2')
  await shot(page, 'sel-04-po-lines-undo')
  // the header box: every line, then remove them all
  await page.getByTestId('lines-sel-all').check()
  await expect(page.getByTestId('lines-sel-count')).toHaveText('4 lines selected')
  await page.getByTestId('lines-remove-selected').click()
  await page.getByTestId('lines-remove-yes').click()
  await expect(dr.locator('.line-table')).toContainText('No lines yet')
  await page.getByTestId('lines-undo').click()
  await expect(dr.locator('.totals').last()).toContainText('660.00')
})

test('setup (finance, owner receives): three draft orders, one issued order and one received order', async ({ page }) => {
  await signIn(page, 'arjun')
  const mk = (sku: string, qty: number) => post(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku, qty, unitPrice: '10' }] })
  d1 = await mk('SWT-1G', 1); d2 = await mk('SWT-1G', 2); d3 = await mk('SWT-1G', 3)
  issued = await mk('SWT-1G', 4); await post(page, `/purchase-orders/${issued.id}/confirm`, {})
  posted = await mk('SWT-1G', 5); await post(page, `/purchase-orders/${posted.id}/confirm`, {})
  await signIn(page, 'layla')
  await post(page, `/purchase-orders/${posted.id}/receive`, { date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date()), lines: [{ lineNo: 1, qty: '5' }] })
})

test('lists (finance): tick rows, the header box, export only the ticked rows', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/procurement/orders')
  // the list looks and opens as before until Select is pressed
  await expect(page.getByTestId(`sel-${d1.id}`)).toHaveCount(0)
  await page.getByTestId('list-select').click()
  await expect(page.getByTestId(`sel-${d1.id}`)).toBeVisible()
  await expect(page.getByTestId('sel-bar')).toHaveCount(0)
  await page.getByTestId(`sel-${d1.id}`).check()
  await page.getByTestId(`sel-${d3.id}`).check()
  await expect(page.getByTestId('sel-bar-count')).toHaveText('2 selected')
  expect(await indeterminate(page, 'sel-page')).toBe(true)
  await shot(page, 'sel-05-po-list-two-ticked')
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('sel-export').click()])
  const csv = readFileSync(await dl.path(), 'utf8').trim().split(/\r?\n/)
  expect(csv.length).toBe(3) // header and the two ticked orders
  expect(csv.join('\n')).toContain(d1.docNo); expect(csv.join('\n')).toContain(d3.docNo); expect(csv.join('\n')).not.toContain(d2.docNo)
  // a search that hides one ticked row: it stays ticked, is counted as hidden and is left alone
  await page.getByTestId('grid-search').fill(d1.docNo)
  await expect(page.getByTestId('sel-bar-count')).toHaveText('1 selected')
  await expect(page.getByTestId('sel-bar-hidden')).toContainText('1 more ticked but hidden')
  await shot(page, 'sel-06-po-list-hidden-by-filter')
  await page.getByTestId('grid-search').fill('')
  await expect(page.getByTestId('sel-bar-count')).toHaveText('2 selected')
  // the header box ticks the page, ticked again clears it
  await page.getByTestId('sel-page').check()
  expect(await indeterminate(page, 'sel-page')).toBe(false)
  await page.getByTestId('sel-page').uncheck()
  await expect(page.getByTestId('sel-bar')).toHaveCount(0)
  // Done selecting hides the boxes again and clears what was ticked
  await page.getByTestId(`sel-${d2.id}`).check()
  await page.getByTestId('list-select').click()
  await expect(page.getByTestId(`sel-${d2.id}`)).toHaveCount(0)
  await expect(page.getByTestId('sel-bar')).toHaveCount(0)
})

let q1: Row, q2: Row, q3: Row, qAcc: Row
test('setup (sales): three draft quotations and one accepted into a sales order', async ({ page }) => {
  await signIn(page, 'aisha')
  const mk = (qty: number) => post(page, '/quotations', { customerId: 'c1', branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty }] })
  q1 = await mk(1); q2 = await mk(2); q3 = await mk(3); qAcc = await mk(4)
  await post(page, `/quotations/${qAcc.id}/convert`, { wh: 'WH-DXB-MAIN' })
})

test('lists (sales): Delete selected checks every record first; Keep deletes nothing; drafts go, the accepted quotation stays with its reason', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/quotations')
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' })
  // the list opens on a status tab; All shows every quotation
  const all = page.getByRole('tab', { name: 'All' })
  if (await all.isVisible().catch(() => false)) await all.click()
  await page.getByTestId('list-select').click()
  for (const o of [q1, q3, qAcc]) await page.getByTestId(`sel-${o.id}`).check()
  await expect(page.getByTestId('sel-bar-count')).toHaveText('3 selected')
  await page.getByTestId('sel-delete').click()
  await expect(page.getByTestId('bulk-del-can').locator('li')).toHaveCount(2)
  await expect(page.getByTestId('bulk-del-kept').locator('li')).toHaveCount(1)
  await expect(page.getByTestId('bulk-del-kept')).toContainText(qAcc.docNo)
  await expect(page.getByTestId('bulk-del-kept')).toContainText(/accepted/i)
  await shot(page, 'sel-07-quotations-delete-check')
  await page.getByTestId('bulk-del-keep').click()
  let still = await apiGet<Row[]>(page, '/quotations')
  for (const o of [q1, q3]) expect(still.some(p => p.id === o.id)).toBe(true)
  await page.getByTestId('sel-delete').click()
  await page.getByTestId('bulk-del-yes').click()
  await expect(page.getByTestId('bulk-del-summary')).toHaveText('2 records deleted.')
  await expect(page.getByTestId('bulk-del-results')).toContainText(q1.docNo)
  await shot(page, 'sel-08-quotations-deleted-outcome')
  await page.getByTestId('bulk-del-ok').click()
  still = await apiGet<Row[]>(page, '/quotations')
  expect(still.some(p => p.id === q1.id)).toBe(false); expect(still.some(p => p.id === q3.id)).toBe(false)
  for (const o of [q2, qAcc]) expect(still.some(p => p.id === o.id)).toBe(true)
  // the deleted rows left the selection; the accepted one stays ticked
  await expect(page.getByTestId('sel-bar-count')).toHaveText('1 selected')
})

test('server: every id is checked again; duplicates once, unknown and refused ids reported, nothing posted deleted, empty refused', async ({ page }) => {
  await signIn(page, 'aisha')
  const r = await post(page, '/records/quotation/bulk-delete', { ids: [q2.id, q2.id, 'no-such-quote', qAcc.id] })
  expect(r.results.length).toBe(3)
  expect(r.results[0]).toMatchObject({ id: q2.id, ok: true })
  expect(r.results[1]).toMatchObject({ id: 'no-such-quote', ok: false })
  expect(r.results[2]).toMatchObject({ id: qAcc.id, ok: false })
  expect(r.results[2].error).toMatch(/cannot be deleted/)
  expect(r.deleted).toBe(1); expect(r.refused).toBe(2)
  // the same request again: already gone, reported, nothing else touched
  const again = await post(page, '/records/quotation/bulk-delete', { ids: [q2.id] })
  expect(again.results[0].ok).toBe(false)
  expect((await page.request.post('/api/records/quotation/bulk-delete', { data: { ids: [] } })).status()).toBe(400)
  // posted documents are never deleted, in bulk either
  await signIn(page, 'arjun')
  const p = await post(page, '/records/purchase_order/bulk-delete', { ids: [posted.id] })
  expect(p.results[0].ok).toBe(false); expect(p.results[0].error).toMatch(/received/i)
  await signIn(page, 'layla')
  const inv = (await apiGet<Row[]>(page, '/sales-invoices'))[0]
  if (inv) { const x = await post(page, '/records/sales_invoice/bulk-delete', { ids: [inv.id] }); expect(x.results[0].ok).toBe(false); expect(x.results[0].error).toMatch(/credit note/i) }
})

test('roles: warehouse and HR get no Delete selected on quotations or orders; the server refuses a role that may not delete', async ({ page }) => {
  await signIn(page, 'aisha')
  const x = await post(page, '/quotations', { customerId: 'c1', branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty: 1 }] })
  await signIn(page, 'mariam')
  const r = await page.request.post('/api/records/quotation/bulk-delete', { data: { ids: [x.id] } })
  expect(r.status()).toBe(200)
  const j = await r.json(); expect(j.results[0].ok).toBe(false); expect(j.results[0].error).toMatch(/role|not found/i)
  await page.goto('/#/procurement/orders')
  await expect(page.getByTestId('sel-delete')).toHaveCount(0)
  await expect(page.getByTestId('list-select')).toHaveCount(0)
  await shot(page, 'sel-09-hr-no-delete-selected')
  await signIn(page, 'yousuf')
  await page.goto('/#/procurement/orders')
  await expect(page.locator('.dt').first()).toBeVisible()
  await page.getByTestId('list-select').click()
  await page.locator('tbody input.sel-check').first().check()
  await expect(page.getByTestId('sel-export')).toBeVisible()
  await expect(page.getByTestId('sel-delete')).toHaveCount(0)
  await shot(page, 'sel-10-warehouse-orders-export-only')
  await signIn(page, 'aisha')
  expect((await apiGet<Row[]>(page, '/quotations')).some(q => q.id === x.id)).toBe(true)
})

let gA: Row, gB: Row
test('goods receipt (warehouse, Sharjah): the header box ticks every order that can go together; only the ticked lines come in', async ({ page }) => {
  await signIn(page, 'arjun')
  gA = await post(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'DB-12W', qty: 6, unitPrice: '140' }, { sku: 'SKT-13A', qty: 40, unitPrice: '8.5' }] })
  gB = await post(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'SWT-1G', qty: 25, unitPrice: '6' }, { sku: 'LED-12', qty: 8, unitPrice: '30' }] })
  for (const o of [gA, gB]) await post(page, `/purchase-orders/${o.id}/confirm`, {})
  await signIn(page, 'yousuf')
  await page.goto('/#/procurement/receipts')
  await page.getByTestId('grn-new').click()
  await page.getByTestId('pick-multi-btn').click()
  await page.getByTestId('grn-multi-supplier').selectOption({ label: 'Northgate Switchgear Trading LLC' })
  await expect(page.getByTestId(`grn-multi-po-${gA.docNo}`)).toBeVisible()
  await expect(page.getByTestId(`grn-multi-status-${gA.docNo}`)).toHaveText('Pending receipt')
  await page.getByTestId('grn-multi-pick-all').check()
  await expect(page.getByTestId(`grn-multi-pick-${gA.docNo}`)).toBeChecked()
  await expect(page.getByTestId(`grn-multi-pick-${gB.docNo}`)).toBeChecked()
  // only these two orders on this receipt: any other open order of the supplier is unticked
  const ticked = await page.locator('[data-testid^="grn-multi-pick-"]:checked').evaluateAll(xs => xs.map(x => x.getAttribute('data-testid')!))
  for (const id of ticked) if (id !== `grn-multi-pick-${gA.docNo}` && id !== `grn-multi-pick-${gB.docNo}` && id !== 'grn-multi-pick-all') await page.getByTestId(id).uncheck()
  await expect(page.getByTestId('grn-multi-lines-count')).toHaveText('4 of 4 lines selected for this receipt')
  // line 2 of the first order did not come; the second order's first line came in part
  await page.getByTestId(`grn-multi-line-on-${gA.docNo}-2`).uncheck()
  await expect(page.getByTestId(`grn-multi-qty-${gA.docNo}-2`)).toBeDisabled()
  expect(await indeterminate(page, 'grn-multi-lines-all')).toBe(true)
  await page.getByTestId(`grn-multi-qty-${gB.docNo}-1`).fill('10')
  await expect(page.getByTestId('grn-multi-lines-count')).toHaveText('3 of 4 lines selected for this receipt')
  // 6 × 140 + 10 × 6 + 8 × 30 = 1,140
  await expect(drawer(page).locator('.totals').last()).toContainText('1,140.00')
  await shot(page, 'sel-11-grn-several-orders-chosen-lines')
  await page.getByTestId('grn-multi-dn').fill('NSW-DN-LINES')
  await page.getByTestId('grn-multi-save').click()
  await expect(toast(page)).toContainText(/Goods received/)
  await expect(page.getByTestId('grn-orders')).toContainText(gA.docNo)
  await expect(page.getByTestId('grn-orders')).toContainText(gB.docNo)
  await shot(page, 'sel-12-grn-posted-two-orders')
  const a = await apiGet<Row>(page, `/purchase-orders/${gA.id}`), b = await apiGet<Row>(page, `/purchase-orders/${gB.id}`)
  expect(Number(a.lines[0].received)).toBe(6); expect(Number(a.lines[1].received)).toBe(0)
  expect(Number(b.lines[0].received)).toBe(10); expect(Number(b.lines[1].received)).toBe(8)
  expect(a.status).toBe('partly_received'); expect(b.status).toBe('partly_received')
  // the untaken line and the rest of the part line are still open for the next receipt
  const open = await apiGet<Row[]>(page, '/goods-receipts/open-lines?supplierId=s3')
  expect(open.find(l => l.poId === gA.id && l.lineNo === 2)?.toReceive).toMatch(/^40(\.0+)?$/)
  expect(open.find(l => l.poId === gB.id && l.lineNo === 1)?.toReceive).toMatch(/^15(\.0+)?$/)
  // a receipt is posted: it cannot be deleted in bulk either
  const grnId = (await apiGet<Row[]>(page, '/goods-receipts')).find(g => g.deliveryNote === 'NSW-DN-LINES')?.id
  if (grnId) { await signIn(page, 'arjun'); const g = await post(page, '/records/goods_receipt/bulk-delete', { ids: [grnId] }); expect(g.results[0].ok).toBe(false) }
})
