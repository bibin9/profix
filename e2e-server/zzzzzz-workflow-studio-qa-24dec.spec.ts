import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { addItem } from './add-item'

/* Workflow Studio QA report (23 Dec): Workflow Studio and My Tasks open before the books are read, and whatever needs the books
   waits instead of showing zeros; an invoice by Sales says that its goods still have to be delivered, on the form and when it
   is posted; an order already invoiced names its invoice; leave sent by the only HR officer waits for the Owner; the Studio
   is in Arabic, on the canvas too. As Sales, Finance, HR, Warehouse and the Owner. Screenshots to SHOTS_DIR. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(350); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const api = async (page: Page, method: 'get' | 'post' | 'put' | 'delete', path: string, data?: object) => { const r = await page.request[method]('/api' + path, data ? { data } : undefined); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return await r.json() as Row }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  expect((await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })).status()).toBe(200)
  await page.goto('/'); await page.evaluate(() => localStorage.removeItem('profix.e2e.submitDrafts')); await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const go = async (page: Page, hash: string) => { await page.goto(`/#/${hash}`); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const publish = async (page: Page, flow: string, definition: object) => { await api(page, 'put', `/process/templates/pt-${flow}/draft`, { definition }); await api(page, 'post', `/process/templates/pt-${flow}/publish`, { note: '24.12' }) }
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)
const DELIVERS = /Bill and deliver in one step/, LATER = /The goods stay in the warehouse until the warehouse sends the delivery note/

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())

/** Holds back the ledger's answer (or, for a role without it, the invoices'), so the time before the books are here can be looked at. */
const hold = async (page: Page) => {
  let letGo = () => {}; const gate = new Promise<void>(r => { letGo = r })
  await page.route(/\/api\/(gl|report-data\/sales|stock-moves|sales-orders)(\?|$)/, async r => { await gate; await r.continue().catch(() => undefined) })
  return letGo
}

test('Workflow Studio opens before the books; another screen, a document and the search wait for them and then show', async ({ page }) => {
  await signIn(page, 'layla')
  const letGo = await hold(page)
  await page.goto('/#/settings/process'); await page.reload()
  await expect(page.getByTestId('ps-flow-sales')).toBeVisible({ timeout: 15_000 }); await expect(page.getByTestId('ps-steps')).toBeVisible()
  await shot(page, '01-studio-open-while-books-load')
  // what was typed here stays when the books arrive
  await page.getByTestId('ps-rule-numbering').selectOption({ index: 1 }); await expect(page.getByTestId('ps-save')).toBeEnabled()
  await page.locator('.search input').first().fill('LED-12')
  await expect(page.getByTestId('search-pending').or(page.locator('.search-hit').first())).toBeVisible()
  await expect(page.getByText('No matches.')).toHaveCount(0)
  await page.keyboard.press('Escape')
  letGo()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __profixLoad?: { requests: number } }).__profixLoad?.requests ?? 0), { timeout: 20_000 }).toBeGreaterThan(40)
  await expect(page.getByTestId('ps-save')).toBeEnabled()
  await page.getByTestId('ps-discard').click()
})

test('a screen that needs the books says they are loading, never an empty list, and fills by itself', async ({ page }) => {
  await signIn(page, 'layla')
  const letGo = await hold(page)
  await page.goto('/#/reports/approvals'); await page.reload()
  await expect(page.getByTestId('proc-approvals')).toBeVisible({ timeout: 15_000 })
  await shot(page, '02-my-tasks-open-while-books-load')
  await page.evaluate(() => { location.hash = '#/sales/invoices' })
  await expect(page.getByTestId('books-wait')).toBeVisible()
  await shot(page, '03-invoices-wait-for-books')
  letGo()
  await expect(page.getByTestId('books-wait')).toHaveCount(0, { timeout: 20_000 })
  await expect(page.getByTestId('inv-new')).toBeVisible()
})

test('books that cannot be read are said so, with Try again', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.route(/\/api\/gl(\?|$)/, r => r.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"no"}' }))
  await page.goto('/#/reports/approvals'); await page.reload()
  await expect(page.getByTestId('proc-approvals')).toBeVisible({ timeout: 15_000 })
  await page.evaluate(() => { location.hash = '#/finance/bills' })
  await expect(page.getByTestId('books-again')).toBeVisible({ timeout: 20_000 })
  await shot(page, '04-books-could-not-load')
  await page.unroute(/\/api\/gl(\?|$)/)
  await page.getByTestId('books-again').click()
  await expect(page.getByTestId('books-again')).toHaveCount(0, { timeout: 20_000 }); await expect(page.getByTestId('books-wait')).toHaveCount(0, { timeout: 20_000 })
})

const invoice = async (page: Page, sku: string, qty: string) => {
  await go(page, 'sales/invoices'); await page.getByTestId('inv-new').click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await addItem(page, sku); await page.getByTestId(`qty-${sku}`).fill(qty)
}
const submitted = async (page: Page) => {
  await drawer(page).getByTestId('inv-save').click(); await expect(toast(page)).toContainText(/saved as draft DRF-/)
  await page.getByTestId('pdraft-submit').click(); await expect(toast(page)).toContainText(/posted from draft/, { timeout: 15_000 })
  return (await toast(page).textContent())!
}

test('Sales: the invoice form and its confirmation say that the warehouse still delivers', async ({ page }) => {
  await signIn(page, 'aisha'); await invoice(page, 'LED-12', '1')
  await expect(page.getByTestId('inv-explain')).toHaveText(LATER)
  await shot(page, '05-sales-invoice-form')
  expect(await submitted(page)).toMatch(/The goods are still in the warehouse: the warehouse sends the delivery note/)
  await shot(page, '06-sales-invoice-posted')
})

test('the Owner delivers in the same step, as before, and is not told to deliver again; Sales billing a service is not either', async ({ page }) => {
  const sku = `SVC-${Date.now().toString(36).toUpperCase()}`
  await signIn(page, 'layla'); await api(page, 'post', '/items', { sku, name: `Site visit ${sku}`, uom: 'PCS', kind: 'service', salePrice: '100' })
  await invoice(page, 'LED-12', '1'); await expect(page.getByTestId('inv-explain')).toHaveText(DELIVERS)
  await shot(page, '07-owner-invoice-form')
  expect(await submitted(page)).not.toMatch(/still in the warehouse/)
  await shot(page, '08-owner-invoice-posted')
  await signIn(page, 'aisha'); await invoice(page, sku, '1')
  expect(await submitted(page)).not.toMatch(/still in the warehouse/)
})

test('an order invoiced meanwhile: Deliver names the invoice to deliver from', async ({ page }) => {
  await signIn(page, 'layla'); await api(page, 'get', '/process/setup'); await publish(page, 'sales', { rules: { saleOrder: ['delivery_first', 'invoice_first'] } })
  const o = await api(page, 'post', '/sales-orders', { customerId: 'c5', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 3, unitPrice: '50' }] }); await api(page, 'post', `/sales-orders/${o.id}/confirm`, {})
  const inv = await api(page, 'post', `/sales-orders/${o.id}/invoice`, {})
  const r = await page.request.post(`/api/sales-orders/${o.id}/deliver`, { data: {} })
  expect(r.status()).toBe(409); expect(await r.text()).toContain(`open ${inv.docNo} and choose Create delivery note.`)
  // the button it names is there, on the invoice it names, and sends the goods
  await go(page, 'sales/invoices'); await page.locator('main tbody tr').filter({ hasText: inv.docNo }).first().click()
  const b = drawer(page).getByRole('button', { name: 'Create delivery note' }); await expect(b.first()).toBeVisible()
  await shot(page, '09-invoice-names-create-delivery-note')
  await publish(page, 'sales', { rules: {} })
})

test('leave sent by the only HR officer waits for the Owner, in her own list and in the Owner’s', async ({ page }) => {
  await signIn(page, 'layla'); await publish(page, 'books', { approvals: [{ id: 'r-leave', name: 'Leave to HR', gate: 'leave.submit', conditions: {}, separate: true, levels: [{ name: '', need: 'any', roles: ['hr'], users: [] }] }] })
  await signIn(page, 'mariam')
  const e = (await api(page, 'get', '/employees') as unknown as Row[] | { rows: Row[] }), emp = (Array.isArray(e) ? e : e.rows)[0]!
  let n = 40; while (new Date(day(n)).getUTCDay() !== 1) n++
  const d = await api(page, 'post', '/posting-drafts', { docType: 'leave', path: '/leaves', payload: { empId: emp.id, type: 'Annual', from: day(n), to: day(n + 1), note: '' }, form: { typed: 1 }, summary: { party: emp.name, branchId: emp.branchId } })
  await api(page, 'post', `/posting-drafts/${d.draft.id}/submit`, {})
  const words = 'Owner (HR & Payroll Officer cannot approve this one)'
  await go(page, 'reports/approvals'); await page.getByTestId('pa-tab-sent').click()
  await expect(page.getByTestId('proc-approvals')).toContainText(words); await shot(page, '10-hr-sees-owner')
  await signIn(page, 'layla'); await go(page, 'reports/approvals')
  await expect(page.getByTestId('proc-approvals')).toContainText(d.draft.draftNo); await shot(page, '11-owner-decides-leave')
  const q = await api(page, 'get', '/approvals'); const x = (q.rows as Row[] ?? q as unknown as Row[]).find(r => r.docNo === d.draft.draftNo)!
  await api(page, 'post', `/approvals/${x.id}/approve`, {})
  await publish(page, 'books', { approvals: [] })
})

test('the Studio in Arabic: every flow, panel and the canvas, with only names left as they are written', async ({ page }) => {
  test.setTimeout(120_000)
  await signIn(page, 'layla')
  const s = await api(page, 'get', '/process/setup'), companies: Row[] = []
  for (const kind of ['customers', 'suppliers']) { const r = await api(page, 'get', `/${kind}`); companies.push(...(Array.isArray(r) ? r : r.rows ?? r[kind])) }
  const names = [...s.users, ...s.branches, ...(s.warehouses ?? []), ...(s.parties ?? []), ...(s.partyGroups ?? []), ...companies].map((x: Row) => String(x.name)).concat(s.departments ?? [], s.categories ?? [], ['PROfixs', 'AED', 'VAT', 'React Flow', 'Alt+C'])
    .sort((a, b) => b.length - a.length)
  await go(page, 'settings/process'); await page.getByTestId('user-menu').click(); await page.getByTestId('lang-toggle').click(); await page.keyboard.press('Escape')
  const left = async (where: string) => {
    const texts = await page.evaluate(() => {
      const out: string[] = []
      for (const root of [document.querySelector('main')!, ...document.querySelectorAll('.modal, .drawer')]) {
        const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        while (w.nextNode()) { const e = w.currentNode.parentElement; if (e && !e.closest('script, style, svg') && (e.tagName === 'OPTION' || e.checkVisibility())) out.push(w.currentNode.textContent!.trim()) }
      }
      return out
    })
    const english = [...new Set(texts)].filter(x => { let r = x; for (const n of names) r = r.split(n).join(''); return /[A-Za-z]{3}/.test(r) })
    expect(english, where).toEqual([])
  }
  const shut = () => page.getByTestId('ps-panel-close').click()
  for (const f of ['sales', 'purchase', 'transfer', 'books', 'masters', 'crm']) { await page.getByTestId(`ps-flow-${f}`).click(); await page.waitForTimeout(150); await left(f) }
  await page.getByTestId('ps-flow-sales').click(); await shot(page, '12-arabic-sales')
  await page.getByTestId('ps-chip-approval-sales_order').click(); await left('step'); await page.getByTestId('ps-rule-new').click(); await left('rule'); await shot(page, '13-arabic-rule')
  await page.locator('.modal').getByRole('button', { name: 'إلغاء', exact: true }).last().click(); await shut()
  for (const [id, n] of [['ps-approvers', '14'], ['ps-versions', '15'], ['ps-calendar', ''], ['ps-waits', '']] as const) { await page.getByTestId(id).click(); await page.waitForTimeout(300); await left(id); if (n) await shot(page, `${n}-arabic-${id.slice(3)}`); await shut() }
  await page.getByTestId('ps-test').click(); await page.getByTestId('ps-t-run').click(); await page.getByTestId('ps-t-result').waitFor(); await left('test'); await shot(page, '16-arabic-test'); await shut()
  await page.getByTestId('ps-view-canvas').click(); await page.getByTestId('cv-new-rule').first().click()
  await expect(page.getByTestId('cv-active').locator('option').first()).toHaveText('مفعّلة'); await left('canvas'); await shot(page, '17-arabic-canvas')
  // the level with nobody on it is marked on that level, in Arabic too
  await page.locator('[data-testid^="cv-level-"]').first().click(); await expect(page.getByTestId('cv-problem').first()).toHaveText('اختر معتمداً واحداً على الأقل.')
  await page.getByTestId('ps-discard').click()
  await page.getByTestId('user-menu').click(); await page.getByTestId('lang-toggle').click()
})

test('publishing says that new papers of older orders follow the new approval rules: sales and purchase, now and at a set time, in both languages; and an older order\'s delivery then waits', async ({ page }) => {
  test.setTimeout(120_000)
  await signIn(page, 'layla'); await api(page, 'get', '/process/setup')
  await publish(page, 'sales', {})
  const so = await api(page, 'post', '/sales-orders', { customerId: 'c2', wh: 'WH-SHJ', lines: [{ sku: 'LED-12', qty: 2, unitPrice: '50' }] }); await api(page, 'post', `/sales-orders/${so.id}/confirm`, {})
  const rule = { id: 'r-dn', name: 'Owner sees every delivery', gate: 'delivery.post', conditions: {}, separate: true, levels: [{ name: '', need: 'any', roles: ['owner'], users: [] }] }
  await api(page, 'put', '/process/templates/pt-sales/draft', { definition: { approvals: [rule] } })
  await go(page, 'settings/process')
  const older = page.getByTestId('ps-publish-older'), cancel = () => page.locator('.modal').getByRole('button', { name: /^(Cancel|إلغاء)$/ }).click()
  await page.getByTestId('ps-flow-sales').click(); await page.getByTestId('ps-publish').click()
  await expect(older).toHaveText('A new delivery note or invoice follows the approval rules live when it is submitted, even when its order is older.'); await shot(page, '18-publish-older-orders')
  await page.getByTestId('ps-publish-later').click(); await expect(older).toBeVisible(); await cancel()
  await page.getByTestId('user-menu').click(); await page.getByTestId('lang-toggle').click(); await page.keyboard.press('Escape')
  await page.getByTestId('ps-publish').click(); await expect(older).toContainText('حتى لو كان أمر البيع أقدم'); await shot(page, '19-arabic-publish-older-orders'); await cancel()
  await page.getByTestId('user-menu').click(); await page.getByTestId('lang-toggle').click(); await page.keyboard.press('Escape')
  // published from the screen, then the warehouse sends the order that was confirmed before it
  await page.getByTestId('ps-publish').click(); await page.getByTestId('ps-publish-note').fill('Owner sees every delivery'); await page.getByTestId('ps-publish-save').click(); await expect(toast(page)).toContainText('Published')
  await signIn(page, 'yousuf')
  const d = (await api(page, 'post', '/posting-drafts', { docType: 'delivery', path: `/sales-orders/${so.id}/deliver`, payload: { lines: [{ lineNo: 1, qty: 2 }] }, form: { typed: 1 }, summary: { party: '', branchId: 'BR-SHJ' } })).draft
  expect((await api(page, 'post', `/posting-drafts/${d.id}/submit`, {})).draft.approval.status).toBe('pending')
  await signIn(page, 'layla'); await go(page, 'reports/approvals'); await expect(page.getByTestId(`pa-row-${d.draftNo}`)).toBeVisible(); await expect(page.getByTestId(`pa-approve-${d.draftNo}`)).toBeVisible(); await shot(page, '20-older-order-delivery-waits')
  // purchase says it for its own papers; a flow with no orders does not say it
  await go(page, 'settings/process'); await page.getByTestId('ps-flow-purchase').click()
  await api(page, 'put', '/process/templates/pt-purchase/draft', { definition: {} }); await api(page, 'put', '/process/templates/pt-books/draft', { definition: {} }); await page.reload()
  await page.getByTestId('ps-flow-purchase').click(); await page.getByTestId('ps-publish').click(); await expect(older).toHaveText('A new goods receipt or supplier bill follows the approval rules live when it is submitted, even when its order is older.'); await shot(page, '21-publish-purchase'); await cancel()
  await page.getByTestId('ps-flow-books').click(); await page.getByTestId('ps-publish').click(); await expect(page.getByTestId('ps-publish-note')).toBeVisible(); await expect(older).toHaveCount(0); await cancel()
  await api(page, 'delete', '/process/templates/pt-purchase/draft'); await api(page, 'delete', '/process/templates/pt-books/draft'); await publish(page, 'sales', {})
})
