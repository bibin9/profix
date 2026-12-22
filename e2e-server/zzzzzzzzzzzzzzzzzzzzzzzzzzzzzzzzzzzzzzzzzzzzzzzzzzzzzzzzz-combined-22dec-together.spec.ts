import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { addItem } from './add-item'

/* Combined regression of the 21-22 Dec changes, second part: documents made from several orders together also save as a
   draft first, and who may see, open and submit a draft of each kind, by role and branch. Screenshots to SHOTS_DIR. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const ready = async (page: Page) => expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.evaluate(() => { localStorage.removeItem('profix.e2e.submitDrafts'); localStorage.removeItem('profix.e2e.openAfterSave') })
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await ready(page)
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<Row>
const post = async (page: Page, path: string, data: object = {}) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), `${path} ${await r.text()}`).toBe(200); return r.json() as Promise<Row> }
const onHand = async (page: Page, sku: string, wh: string) => Number(((await get(page, '/stock')) as unknown as Row[]).find(r => r.sku === sku && r.wh === wh)?.onHand ?? 0)
const today = () => new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
const uniq = () => `${Date.now() % 1000000}${Math.floor(Math.random() * 90 + 10)}`
const WH = 'WH-DXB-MAIN'
/** A page opened with every branch the user works in. */
const go = async (page: Page, url: string) => {
  await page.goto(url); await page.reload(); await ready(page)
  const b = page.getByTestId('branch-select')
  if (await b.isVisible().catch(() => false)) {
    const v = await b.locator('option').evaluateAll(o => o.map(x => (x as HTMLOptionElement).value))
    if (v.includes('all')) await b.selectOption('all')
  }
}
/** After Save: the draft panel, with one of each button; answers its number. */
const kept = async (page: Page, name: string) => {
  await expect(toast(page)).toContainText(/saved as draft DRF-/)
  const v = page.getByTestId('pdraft-view')
  await expect(v).toBeVisible()
  for (const b of ['edit', 'delete', 'submit']) await expect(page.getByTestId(`pdraft-${b}`)).toHaveCount(1)
  // the message that it was saved never covers the draft's own buttons, and every line says what it is
  const msg = await toast(page).boundingBox(), btn = await page.getByTestId('pdraft-submit').boundingBox()
  expect(msg!.y + msg!.height <= btn!.y || msg!.x > btn!.x + btn!.width || msg!.y >= btn!.y + btn!.height, 'the message is clear of Submit').toBe(true)
  for (const td of await page.locator('[data-testid="pdraft-lines"] tbody tr td:first-child').allInnerTexts()) expect(td.trim()).not.toMatch(/^$|^Line \d+ of the order$/)
  await shot(page, `${name}-1-draft`)
  return (await v.getAttribute('data-no'))!
}
/** Submit: the draft's buttons go, and the posted document it became opens. */
const submit = async (page: Page, name: string) => {
  await page.getByTestId('pdraft-submit').click()
  await expect(page.getByTestId('pdraft-submit')).toHaveCount(0)
  await expect(page.getByTestId('pdraft-view')).toHaveCount(0)
  const said = await toast(page).innerText()
  const no = /posted from draft/.test(said) ? / ((?:[A-Z]+-)+\d{4}-\d+)/.exec(said)?.[1] : undefined
  expect(no, said).toBeTruthy()
  await expect(drawer(page)).toContainText(no!)
  await shot(page, `${name}-3-posted`)
  return no!
}
const openRow = async (page: Page, url: string, no: string) => {
  await go(page, url)
  const f = page.getByPlaceholder(/Filter this list|Search|Filter/).first()
  if (await f.isVisible().catch(() => false)) await f.fill(no)
  await page.getByRole('row', { name: new RegExp(no) }).first().locator('td').first().click()
  await expect(drawer(page)).toContainText(no)
}



test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())

let cust: Row, sup: Row, so1: Row, so2: Row, po1: Row, po2: Row, inv1: Row, inv2: Row
const noSubmitAtOnce = async (page: Page, save: string) => { await expect(page.getByTestId(save)).toHaveText('Save'); await expect(page.getByTestId(save)).toHaveCount(1) }

test('setup: a customer with two orders, a supplier with two purchase orders, in Sharjah', async ({ page }) => {
  await signIn(page, 'layla')
  const u = uniq()
  cust = await post(page, '/customers', { name: `Together Trading ${u}`, phone: '+971 6 555 0171', city: 'Sharjah', creditDays: 30, creditLimit: '0' })
  sup = await post(page, '/suppliers', { name: `Together Supplies ${u}`, phone: '+971 6 555 0172', city: 'Sharjah', creditDays: 30 })
  const so = async (sku: string, qty: number) => { const o = await post(page, '/sales-orders', { customerId: cust.id, wh: 'WH-SHJ', lines: [{ sku, qty: String(qty) }] }); await post(page, `/sales-orders/${o.id}/confirm`); return o }
  const po = async (sku: string, qty: number, unitPrice: string) => { const o = await post(page, '/purchase-orders', { supplierId: sup.id, wh: 'WH-SHJ', lines: [{ sku, qty, unitPrice }] }); await post(page, `/purchase-orders/${o.id}/confirm`); return o }
  po1 = await po('SWT-1G', 10, '12'); po2 = await po('SKT-13A', 8, '9')
  so1 = await so('SWT-1G', 4); so2 = await so('SKT-13A', 3)
})

test('one goods receipt over two purchase orders: Save keeps a draft, Edit keeps ticks and quantities, Submit receives', async ({ page }) => {
  await signIn(page, 'layla')
  const q0 = await onHand(page, 'SWT-1G', 'WH-SHJ')
  await go(page, '/#/procurement/receipts')
  await page.getByTestId('grn-new').click()
  await page.getByTestId('pick-multi-btn').click()
  await page.getByTestId('grn-multi-supplier').selectOption(sup.id)
  await page.getByTestId('grn-multi-pick-all').check()
  await page.getByTestId(`grn-multi-qty-${po2.docNo}-1`).fill('5')
  await page.getByTestId('grn-multi-dn').fill('DN-TOG')
  await noSubmitAtOnce(page, 'grn-multi-save')
  await page.getByTestId('grn-multi-save').click()
  await kept(page, 'multi-grn')
  expect(await onHand(page, 'SWT-1G', 'WH-SHJ')).toBe(q0)
  await page.getByTestId('pdraft-edit').click()
  await expect(page.getByTestId(`grn-multi-pick-${po1.docNo}`)).toBeChecked()
  await expect(page.getByTestId(`grn-multi-qty-${po2.docNo}-1`)).toHaveValue('5')
  await expect(page.getByTestId('grn-multi-dn')).toHaveValue('DN-TOG')
  await page.getByTestId(`grn-multi-qty-${po2.docNo}-1`).fill('6')
  await shot(page, 'multi-grn-2-edit')
  await page.getByTestId('grn-multi-save').click()
  await submit(page, 'multi-grn')
  expect(await onHand(page, 'SWT-1G', 'WH-SHJ')).toBe(q0 + 10)
  // made from several orders: deleted and entered again, never amended
  await expect(page.getByTestId('posted-delete')).toBeVisible()
  await expect(page.getByTestId('posted-amend')).toHaveCount(0)
})

test('one bill over two purchase orders, opened from the new bill form: the draft opens alone, then Submit posts it', async ({ page }) => {
  await signIn(page, 'arjun')
  await go(page, '/#/finance/bills')
  await page.getByTestId('bill-new').click()
  { const v = await page.getByTestId('bill-po').locator('option', { hasText: po1.docNo }).getAttribute('value'); await page.getByTestId('bill-po').selectOption(v!) }
  await page.getByTestId('pending-bill').click()
  await page.getByTestId('bill-multi-pick-all').check()
  const ref = `TB-${uniq()}`
  await page.getByTestId('bill-multi-ref').fill(ref)
  await page.getByTestId(`bill-multi-price-${po2.docNo}-1`).fill('8.5')
  await noSubmitAtOnce(page, 'bill-multi-save')
  await page.getByTestId('bill-multi-save').click()
  await kept(page, 'multi-bill')
  await expect(page.locator('.drawer')).toHaveCount(1)
  expect(((await get(page, '/purchase-bills')) as unknown as Row[]).some(b => b.supplierInvoiceNo === ref)).toBe(false)
  await page.getByTestId('pdraft-edit').click()
  await expect(page.getByTestId('bill-multi-ref')).toHaveValue(ref)
  await expect(page.getByTestId(`bill-multi-price-${po2.docNo}-1`)).toHaveValue('8.5')
  await shot(page, 'multi-bill-2-edit')
  await page.getByTestId('bill-multi-save').click()
  const no = await submit(page, 'multi-bill')
  const b = ((await get(page, '/purchase-bills')) as unknown as Row[]).find(x => x.docNo === no)!
  expect(Number(b.total)).toBeCloseTo((120 + 6 * 8.5) * 1.05, 2)
  await expect(page.getByTestId('posted-amend')).toHaveCount(0)
})

test('one delivery note, then one invoice, over two sales orders: drafts first', async ({ page }) => {
  await signIn(page, 'layla')
  const q0 = await onHand(page, 'SWT-1G', 'WH-SHJ')
  await go(page, '/#/sales/orders')
  await page.getByTestId('so-multi-deliver').click()
  await page.getByTestId('so-multi-customer').selectOption(cust.id)
  await page.getByTestId('so-multi-pick-all').check()
  await page.getByTestId('so-multi-vehicle').fill('SHJ 7781')
  await noSubmitAtOnce(page, 'so-multi-save')
  await page.getByTestId('so-multi-save').click()
  await kept(page, 'multi-delivery')
  expect(await onHand(page, 'SWT-1G', 'WH-SHJ')).toBe(q0)
  await page.getByTestId('pdraft-edit').click()
  await expect(page.getByTestId('so-multi-vehicle')).toHaveValue('SHJ 7781')
  await expect(page.getByTestId(`so-multi-pick-${so2.docNo}`)).toBeChecked()
  await shot(page, 'multi-delivery-2-edit')
  await page.getByTestId('so-multi-save').click()
  await submit(page, 'multi-delivery')
  expect(await onHand(page, 'SWT-1G', 'WH-SHJ')).toBe(q0 - 4)
  // Finance bills them on one invoice
  await signIn(page, 'arjun')
  await go(page, '/#/sales/orders')
  await page.getByTestId('so-multi-invoice').click()
  await page.getByTestId('so-multi-customer').selectOption(cust.id)
  await page.getByTestId('so-multi-pick-all').check()
  await page.getByTestId(`so-multi-qty-${so1.docNo}-1`).fill('3')
  await page.getByTestId('so-multi-save').click()
  await kept(page, 'multi-invoice')
  await page.getByTestId('pdraft-edit').click()
  await expect(page.getByTestId(`so-multi-qty-${so1.docNo}-1`)).toHaveValue('3')
  await page.getByTestId('so-multi-save').click()
  const no = await submit(page, 'multi-invoice')
  const inv = ((await get(page, '/sales-invoices')) as unknown as Row[]).find(x => x.docNo === no)!
  const full = await get(page, `/sales-invoices/${inv.id}`)
  expect((full.lines as Row[]).map(l => [l.sku, Number(l.qty)]).sort()).toEqual([['SKT-13A', 3], ['SWT-1G', 3]])
})

test('returns over several invoices and several orders: one draft each, Submit posts a note per document', async ({ page }) => {
  test.setTimeout(150_000)
  await signIn(page, 'layla')
  const mk = () => post(page, '/sales-invoices', { customerId: cust.id, wh: 'WH-SHJ', date: today(), deliver: true, lines: [{ sku: 'SWT-1G', qty: 2, unitPrice: '20' }] })
  inv1 = await mk(); inv2 = await mk()
  await signIn(page, 'arjun')
  await go(page, '/#/sales/returns')
  await page.getByTestId('srn-new').click()
  await page.getByTestId('pick-multi-btn').click()
  await page.getByTestId('ret-multi-party').selectOption(cust.id)
  for (const i of [inv1, inv2]) { await page.getByTestId(`ret-multi-pick-${i.docNo}`).check(); await page.getByTestId(`ret-multi-qty-${i.docNo}-1`).fill('1') }
  await page.getByTestId('ret-multi-reason').fill('Damaged on site')
  await noSubmitAtOnce(page, 'ret-multi-save')
  await page.getByTestId('ret-multi-save').click()
  await kept(page, 'multi-sales-return')
  await page.getByTestId('pdraft-edit').click()
  await expect(page.getByTestId('ret-multi-reason')).toHaveValue('Damaged on site')
  await expect(page.getByTestId(`ret-multi-qty-${inv2.docNo}-1`)).toHaveValue('1')
  await page.getByTestId('ret-multi-save').click()
  await expect(page.getByTestId('pdraft-submit')).toBeVisible()
  await page.getByTestId('pdraft-submit').click()
  await expect(page.getByTestId('returned-together')).toBeVisible()
  await shot(page, 'multi-sales-return-3-posted')
  await signIn(page, 'layla')
  await go(page, '/#/procurement/returns')
  await page.getByTestId('prn-new').click()
  await page.getByTestId('pick-multi-btn').click()
  await page.getByTestId('ret-multi-party').selectOption(sup.id)
  await page.getByTestId('ret-multi-pick-all').check()
  await page.getByTestId(`ret-multi-qty-${po1.docNo}-1`).fill('1')
  await page.getByTestId(`ret-multi-qty-${po2.docNo}-1`).fill('2')
  await page.getByTestId('ret-multi-reason').fill('Wrong rating')
  await page.getByTestId('ret-multi-save').click()
  await kept(page, 'multi-purchase-return')
  await page.getByTestId('pdraft-submit').click()
  await expect(page.getByTestId('returned-together')).toBeVisible()
  await shot(page, 'multi-purchase-return-3-posted')
})

/* who may open and submit a draft of each kind. Drafts made by the Owner in Sharjah; Yousuf works in Sharjah only,
   Aisha in Dubai and Abu Dhabi, Arjun and Mariam everywhere. */
const LIST: Record<string, string> = { invoice: '/#/sales/invoices', delivery: '/#/sales/delivery-notes', grn: '/#/procurement/receipts', stock_entry: '/#/inventory/entries', receipt: '/#/finance/receipts', journal: '/#/finance/journal' }
const D: Record<string, { sharjah: Row; dubai: Row }> = {}
test('roles: each role lists and opens only the drafts of documents it may see, with Submit only where it may post', async ({ page }) => {
  test.setTimeout(240_000)
  await signIn(page, 'layla')
  const c2 = await post(page, '/customers', { name: `Roles Trading ${uniq()}`, phone: '+971 4 555 0173', city: 'Dubai', creditDays: 30, creditLimit: '0' })
  const draft = async (docType: string, path: string, payload: Row) => ((await post(page, '/posting-drafts', { docType, path, payload, form: {}, summary: { party: 'Roles check', amount: 10, date: today(), text: docType } })).draft) as Row
  for (const [k, wh, b] of [['sharjah', 'WH-SHJ', 'BR-SHJ'], ['dubai', WH, 'BR-DXB']] as const) {
    const L = [{ sku: 'LED-12', qty: '1', unitPrice: '40' }]
    const set = async (t: string, path: string, p: Row) => { D[t] = { ...(D[t] ?? {}), [k]: await draft(t, path, p) } as { sharjah: Row; dubai: Row } }
    await set('invoice', '/sales-invoices', { customerId: c2.id, wh, date: today(), lines: L })
    await set('delivery', '/delivery-notes', { customerId: c2.id, wh, date: today(), lines: L })
    await set('grn', '/goods-receipts', { supplierId: sup.id, wh, deliveryNote: '', lines: [{ sku: 'LED-12', qty: '1', unitCost: '21.37' }] })
    await set('stock_entry', '/adjustments', { wh, reason: 'Count', kind: 'in', lines: [{ sku: 'LED-12', qty: '1', unitCost: '21.37' }] })
    await set('receipt', '/customer-receipts', { customerId: c2.id, branchId: b, date: today(), amount: '10', bankAccount: '1110', allocations: [] })
    await set('journal', '/journals', { branchId: b, date: today(), memo: 'Roles', lines: [{ account: '6200', debit: '5', credit: '0' }, { account: '1110', debit: '0', credit: '5' }] })
  }
  // [role, branches it works in, what it may open, what it may submit]
  const M: [string, string[], string[], string[]][] = [
    ['arjun', ['sharjah', 'dubai'], ['invoice', 'delivery', 'grn', 'stock_entry', 'receipt', 'journal'], ['invoice', 'receipt', 'journal']],
    ['aisha', ['dubai'], ['invoice', 'delivery', 'stock_entry'], ['invoice']],
    ['yousuf', ['sharjah'], ['delivery', 'grn', 'stock_entry', 'invoice'], ['delivery', 'grn', 'stock_entry']],
    ['mariam', [], [], []],
  ]
  for (const [who, branches, see, may] of M) {
    await signIn(page, who)
    const list = ((await get(page, '/posting-drafts')).drafts ?? []) as Row[]
    for (const t of Object.keys(D)) for (const k of ['sharjah', 'dubai'] as const) {
      const d = D[t]![k]
      const r = await page.request.get(`/api/posting-drafts/${d.id}`)
      const j = r.ok() ? await r.json() as Row : null
      expect(list.some(x => x.id === d.id), `${who} ${k} ${t}: the list and the draft itself agree`).toBe(r.ok())
      if (!branches.includes(k)) expect(r.ok(), `${who} works outside this branch: ${k} ${t}`).toBe(false)
      else expect(r.ok(), `${who} may ${see.includes(t) ? '' : 'not '}open the ${t} draft`).toBe(see.includes(t))
      if (j) {
        expect(j.actions.includes('submit'), `${who} ${k} ${t}: Submit only where the role may post it`).toBe(may.includes(t))
        expect(j.actions.includes('edit') || j.actions.includes('delete'), `${who} did not make it`).toBe(false)
        // Sales sees no cost of stock
        if (who === 'aisha') expect(JSON.stringify(j), `${who} ${t}: no cost`).not.toContain('21.37')
      }
    }
    // on screen: the panel's buttons are those the server allows
    for (const t of see) {
      const d = D[t]![branches[0] as 'sharjah' | 'dubai']
      await page.goto(`/#/`); await page.reload(); await ready(page)
      await page.goto(LIST[t]!); await page.waitForLoadState('networkidle')
      await page.locator('[data-testid$="tab-draft"]').click()
      await page.getByTestId(`pdraft-row-${d.draftNo}`).click()
      await expect(page.getByTestId('pdraft-view')).toBeVisible()
      await expect(page.getByTestId('pdraft-submit')).toHaveCount(may.includes(t) ? 1 : 0)
      await expect(page.getByTestId('pdraft-edit')).toHaveCount(0)
      await expect(page.getByTestId('pdraft-delete')).toHaveCount(0)
      await shot(page, `role-${who}-${t}`)
    }
  }
})
