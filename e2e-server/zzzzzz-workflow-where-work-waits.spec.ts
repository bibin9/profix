import { test, expect, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { forgetBranches } from './branch-memory'

/* Workflow Studio, Phase 3: where work waits. An administrator reads, on one screen, where documents wait, sees the documents, opens
   one and comes back, follows a suggestion to its setting, and sees before and after a new version. The clock is moved in the
   test database; everything else is done through the application. */
const PW = 'Profix-e2e-2026'
const DB = `${(process.env.TEST_ADMIN_URL ?? 'postgres://profix:profix@localhost:5432/postgres').replace(/\/[^/]*$/, '')}/${process.env.DB ?? 'profix_e2e'}`
// the company's own day: between midnight and 4 in the morning in Dubai the UTC date is still yesterday
const TODAY = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(450); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
interface Row { [k: string]: any } // eslint-disable-line @typescript-eslint/no-explicit-any
const api = async (page: Page, method: 'get' | 'post' | 'put', path: string, data?: object) => { const r = await page.request[method]('/api' + path, data ? { data } : undefined); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return await r.json() as Row }
const signIn = async (page: Page, who: string, pw = PW) => { await page.context().clearCookies(); expect((await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: pw } })).status()).toBe(200) }
// the record is append-only for the application; only this test connection moves the clock, and only inside its own transaction
const sql = (...lines: string[]) => execFileSync('psql', [DB, '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', `BEGIN; SET LOCAL session_replication_role = replica; ${lines.join('; ')}; COMMIT`], { encoding: 'utf8' }).trim()
const ago = (h: number) => `now() - interval '${h} hours'`
const publish = async (page: Page, definition: object, note = 'test setup') => { await api(page, 'put', '/process/templates/pt-sales/draft', { definition }); await api(page, 'post', '/process/templates/pt-sales/publish', { note }) }
const RULE = { id: 'r-wait', name: 'Orders above 2,000', gate: 'sales_order.confirm', conditions: { amountFrom: 2000 }, levels: [{ roles: ['finance'] }] }
const order = async (page: Page, qty: number, wh = 'WH-DXB-MAIN') => await api(page, 'post', '/sales-orders', { customerId: 'c1', wh, lines: [{ sku: 'MCB-32', qty, unitPrice: '60' }] })
const open = async (page: Page, width = 1280) => { await page.setViewportSize({ width, height: 900 }); await page.goto('/#/settings/process'); await page.reload(); await expect(page.getByTestId('ps-state')).toBeVisible({ timeout: 20_000 }); await page.getByTestId('ps-waits').click(); await expect(page.getByTestId('wt-head')).toBeVisible() }
const made: { late: string; invoiced: string[] } = { late: '', invoiced: [] }

test.use({ actionTimeout: 10_000 })
test.beforeEach(() => forgetBranches())
test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000)
  const page = await browser.newPage(); await signIn(page, 'layla'); await api(page, 'get', '/process/setup')
  await api(page, 'post', '/adjustments', { wh: 'WH-DXB-MAIN', reason: 'found', lines: [{ sku: 'MCB-32', qty: 400, unitCost: 4 }] })
  await publish(page, { approvals: [RULE] })
  // six large orders sent for approval, approved, delivered, and invoiced two days later
  const ids: string[] = []
  for (let k = 0; k < 6; k++) {
    await signIn(page, 'layla'); const so = await order(page, 40 + k); ids.push(so.id)
    await api(page, 'post', '/approvals', { docType: 'sales_order', docId: so.id })
    await signIn(page, 'arjun'); const id = (await api(page, 'get', '/approvals/tasks')).rows.find((r: Row) => r.docNo === so.docNo).id
    await api(page, 'post', `/approvals/${id}/approve`, {})
    await signIn(page, 'layla'); await api(page, 'post', `/sales-orders/${so.id}/confirm`, {}).catch(() => undefined)
    await api(page, 'post', `/sales-orders/${so.id}/deliver`, { date: TODAY, vehicle: '', lines: [{ lineNo: 1, qty: k === 5 ? 10 : 40 + k }] })
    await api(page, 'post', `/sales-orders/${so.id}/invoice`, { date: TODAY, delivered: true, lines: [{ lineNo: 1, qty: k === 5 ? 10 : 40 + k }] }); made.invoiced.push(so.docNo)
  }
  const late = await order(page, 3); if (late.status === 'draft') await api(page, 'post', `/sales-orders/${late.id}/confirm`, {}); made.late = late.docNo
  for (const id of ids) sql(
    `UPDATE approval_request SET requested_at=${ago(100)}, decided_at=${ago(86)} WHERE doc_id='${id}'`, `UPDATE approval_step SET at=${ago(86)} WHERE request_id IN (SELECT id FROM approval_request WHERE doc_id='${id}')`,
    `UPDATE audit_log SET at=${ago(101)} WHERE entity='sales_order' AND entity_id='${id}' AND action='create'`, `UPDATE audit_log SET at=${ago(85)} WHERE entity='sales_order' AND entity_id='${id}' AND action='confirm'`,
    `UPDATE delivery_note SET posted_at=${ago(80)} WHERE so_id='${id}'`, `UPDATE sales_invoice SET posted_at=${ago(8)} WHERE so_id='${id}'`)
  sql(`UPDATE audit_log SET at=${ago(960)} WHERE entity='sales_order' AND entity_id='${late.id}'`)
  const po = await api(page, 'post', '/purchase-orders', { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'MCB-32', qty: 10, unitPrice: '30' }] }); if (po.status === 'draft') await api(page, 'post', `/purchase-orders/${po.id}/confirm`, {})
  await api(page, 'post', `/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: 1, qty: 6 }] })
  sql(`UPDATE purchase_order SET created_at=${ago(300)} WHERE id='${po.id}'`, `UPDATE audit_log SET at=${ago(290)} WHERE entity_id='${po.id}' AND action='confirm'`, `UPDATE goods_receipt SET posted_at=${ago(70)} WHERE po_id='${po.id}'`)
  await page.close()
})
test.afterAll(async ({ browser }) => { const page = await browser.newPage(); await signIn(page, 'layla'); await publish(page, {}); await page.close() })

test('one screen: the longest wait, the bars, what waits now; a document opens over the list and closes back to it', async ({ page }) => {
  await signIn(page, 'layla'); await open(page)
  await expect(page.getByTestId('wt-head')).toContainText('Your team’s longest wait: Goods delivered, until they are invoiced. Usually 3 days.')
  await expect(page.getByTestId('wt-usual-delivery_note')).toContainText('Usually'); await expect(page.getByTestId('wt-waiting-delivery_note')).toContainText('the oldest 40 days'); await shot(page, '01-sales-overview')
  await page.getByTestId('wt-open-delivery_note').click(); const doc = page.getByTestId(`wt-doc-${made.late}`); await expect(doc).toBeVisible(); await shot(page, '02-documents-of-a-step')
  // a part delivered order is in both: its first delivery was made, and the rest still waits
  await expect(page.getByTestId('wt-now-delivery_note')).toContainText(made.invoiced[5]!)
  await doc.click(); const drawer = page.locator('aside.drawer').last(); await expect(drawer).toContainText(made.late); await shot(page, '03-document-over-the-list')
  await drawer.getByRole('button', { name: 'Close' }).first().click(); await expect(page.locator('aside.drawer')).toHaveCount(0); await expect(page.getByTestId('wt-now-delivery_note')).toBeVisible()
  await page.keyboard.press('Escape')
})

test('suggestions lead to the setting: the rule, the order of documents, and the old ones; nothing is changed by looking', async ({ page }) => {
  await signIn(page, 'layla'); await open(page)
  await expect(page.getByTestId('wt-tip-reminder')).toContainText('"Orders above 2,000" usually takes 14 hours. Set a reminder'); await shot(page, '04-suggestions')
  await page.getByTestId('wt-tip-go-old').click(); await expect(page.getByTestId('wt-now-delivery_note')).toBeVisible()
  await page.getByTestId('wt-open-r-wait').click(); await expect(page.getByTestId('wt-got-r-wait')).toHaveText('6 approved, 0 sent back, 0 rejected.'); await expect(page.getByTestId('wt-more-r-wait')).toContainText('Arjun'); await page.getByTestId('wt-more-r-wait').scrollIntoViewIfNeeded(); await shot(page, '05-approval-and-approvers')
  await page.getByTestId('wt-tip-go-reminder').click(); await expect(page.getByTestId('ps-waits-panel')).toHaveCount(0); await expect(page.getByTestId('ps-panel-close')).toBeVisible(); await expect(page.locator('.ps-panel')).toContainText('Orders above 2,000'); await shot(page, '06-the-rule')
  await page.getByTestId('ps-panel-close').click(); await page.getByTestId('ps-waits').click(); await page.getByTestId('wt-tip-go-together').click(); await expect(page.getByTestId('ps-order-sale')).toBeInViewport(); await shot(page, '07-order-of-documents')
  await expect(page.getByTestId('ps-save')).toHaveCount(0); expect((await api(page, 'get', '/process/setup')).templates.find((t: Row) => t.id === 'pt-sales').draft).toBeNull()
  // changes not saved in one flow: the settings of another flow stay closed
  await page.getByTestId('ps-rule-partialInvoice').selectOption('no'); await page.getByTestId('ps-waits').click(); await expect(page.getByTestId('wt-tip-go-reminder')).toBeEnabled()
  await page.getByTestId('ps-panel-close').click(); await page.getByTestId('ps-discard').click()
})

test('branch, period and flow; an empty choice says so in plain words', async ({ page }) => {
  await signIn(page, 'layla'); await open(page)
  await page.getByTestId('wt-branch').selectOption({ label: 'Sharjah' }).catch(async () => { await page.getByTestId('wt-branch').selectOption('BR-SHJ') })
  await expect(page.getByTestId('wt')).toHaveAttribute('aria-busy', 'false'); await expect(page.getByTestId(`wt-tip-reminder`)).toHaveCount(0)
  await page.getByTestId('wt-branch').selectOption(''); await page.getByTestId('wt-period').selectOption('365'); await expect(page.getByTestId('wt-tip-reminder')).toBeVisible()
  await page.getByTestId('wt-flow-purchase').click(); await expect(page.getByTestId('wt-goods_receipt')).toContainText('Supplier'); await shot(page, '08-purchase')
  await page.getByTestId('wt-flow-transfer').click(); // other scripts may have left transfers in this database: then their steps are listed, and nothing else
  if (Number(sql('SELECT count(*) FROM transfer'))) await expect(page.getByTestId('wt-head')).toContainText(/No step of your team stands out|longest wait|Nothing to show/); else { await expect(page.getByTestId('wt-head')).toContainText('Nothing to show for this choice yet'); await expect(page.getByTestId('wt-dispatch')).toHaveCount(0) }
  await page.getByTestId('wt-flow-books').click(); await expect(page.getByTestId('wt-head')).toBeVisible(); await expect(page.getByTestId('wt-steps')).toHaveCount(0); await shot(page, '09-accounts')
})

test('before and after a new version', async ({ page }) => {
  await signIn(page, 'layla')
  const at = (from: number, to: number, ids: string[]) => sql(...ids.map(id => `UPDATE approval_request SET requested_at=${ago(from)}, decided_at=${ago(to)} WHERE id='${id}'`))
  const reqs = sql(`SELECT id FROM approval_request WHERE rule->>'id'='r-wait' ORDER BY id`).split('\n'), v = sql(`SELECT id FROM process_version WHERE template_id='pt-sales' AND status='published'`)
  // versions other scripts published before this one stay before it
  sql(`UPDATE process_version SET published_at=published_at - interval '200 hours' WHERE template_id='pt-sales' AND id<>'${v}' AND published_at IS NOT NULL`, `UPDATE process_version SET published_at=${ago(90)} WHERE id='${v}'`); at(170, 140, reqs.slice(0, 3)); at(60, 56, reqs.slice(3))
  await open(page); await page.getByTestId('wt-period').selectOption(`v:${v}`); await expect(page.getByTestId('wt-change-r-wait')).toHaveText(/26 hours faster than before/); await page.getByTestId('wt-r-wait').scrollIntoViewIfNeeded(); await shot(page, '10-before-and-after')
  at(100, 86, reqs)
})

test('a suggestion prepared as a change: a reminder and a higher amount; it joins the draft and only the person saves it', async ({ page }) => {
  await signIn(page, 'layla'); await open(page)
  const draft = async () => (await api(page, 'get', '/process/setup')).templates.find((t: Row) => t.id === 'pt-sales').draft
  await page.getByTestId('wt-tip-do-reminder').click(); const pop = page.getByTestId('tip-pop'); await expect(pop.getByTestId('tip-scope')).toHaveText('Applies to: Company (all branches)')
  await expect(pop.getByTestId('sg-approval-Orders above 2,000')).toContainText('Changed'); await expect(pop.getByTestId('sg-approval-Orders above 2,000')).toContainText('reminder after 7 h'); await expect(pop.getByTestId('sg-was')).not.toContainText('reminder'); await shot(page, '13-a-reminder-prepared')
  // Cancel leaves nothing behind
  await pop.getByRole('button', { name: 'Cancel' }).click(); await expect(pop).toHaveCount(0); await expect(page.getByTestId('ps-save')).toHaveCount(0)
  await page.getByTestId('ps-waits').click(); await page.getByTestId('wt-tip-do-reminder').click(); await page.getByTestId('tip-add').click(); await expect(pop).toHaveCount(0)
  await expect(page.getByTestId('ps-save')).toBeVisible(); expect(await draft(), 'nothing is saved yet').toBeNull()
  // with changes on the screen the settings open, and nothing is prepared over them
  await page.getByTestId('ps-waits').click(); await expect(page.getByTestId('wt-tip-go-reminder')).toBeVisible(); await expect(page.getByTestId('wt-tip-do-reminder')).toHaveCount(0); await page.getByTestId('ps-panel-close').click()
  await page.getByTestId('ps-save').click(); await expect(page.getByTestId('ps-save')).toHaveCount(0); expect((await draft()).definition.approvals[0].levels[0].remindAfterHours).toBe(7)
  // it is in the draft now, so it is not offered a second time; people still work with the version in use
  await page.getByTestId('ps-waits').click(); await expect(page.getByTestId('wt-tip-reminder')).toBeVisible(); await expect(page.getByTestId('wt-tip-do-reminder')).toHaveCount(0); await page.getByTestId('ps-panel-close').click()

  await publish(page, { approvals: [RULE] })
  sql(`INSERT INTO approval_request (company_id,id,doc_type,doc_id,doc_no,doc_version,gate,branch_id,amount,rule,status,requested_by,requested_at,decided_at) SELECT company_id, 'cp-'||g||id, doc_type, 'cp-'||g||id, 'SO-T'||g, 1, gate, branch_id, 3400, rule, 'approved', requested_by, requested_at, decided_at FROM approval_request, generate_series(1,2) g WHERE rule->>'id'='r-wait'`)
  try {
    await open(page); await expect(page.getByTestId('wt-tip-limit')).toContainText('From AED 3,400 instead of 2,000, 18 of them would not have waited for it.'); await shot(page, '14-a-higher-amount-suggested')
    await page.getByTestId('wt-tip-do-limit').click(); await expect(pop.getByTestId('sg-approval-Orders above 3,400')).toContainText('total above AED 3,400'); await expect(pop.getByTestId('sg-was')).toContainText('total above AED 2,000')
    await expect(pop.getByTestId('tip-care')).toContainText('Documents up to AED 3,400 would no longer be asked about by this rule'); await shot(page, '15-a-higher-amount-prepared')
    await page.getByTestId('tip-add').click(); await page.getByTestId('ps-discard').click(); expect(await draft()).toBeNull()
    const lang = (l: string) => page.evaluate(x => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = x; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }, l)
    await lang('ar'); await open(page, 390); await page.getByTestId('wt-tip-do-limit').click(); await expect(page.getByTestId('tip-add')).toBeVisible(); expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0); await shot(page, '16-phone-arabic-tip'); await lang('en')
  } finally { sql(`DELETE FROM approval_request WHERE id LIKE 'cp-%'`) }
})

test('on a phone, in Arabic; and who does not see it', async ({ page }) => {
  await signIn(page, 'layla'); await open(page, 390); await expect(page.getByTestId('wt-head')).toContainText('longest wait')
  await page.getByTestId('wt-open-delivery_note').click(); expect(await page.evaluate(() => { const b = document.querySelector('.ps-panel-body')!; return b.scrollWidth - b.clientWidth })).toBeLessThanOrEqual(0); await shot(page, '11-phone')
  const lang = (l: string) => page.evaluate(x => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = x; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }, l)
  await lang('ar'); await open(page, 390); await expect(page.getByTestId('wt-head')).toContainText('أطول انتظار'); await shot(page, '12-phone-arabic'); await lang('en')
  for (const who of ['aisha', 'yousuf', 'mariam']) { await signIn(page, who); expect((await page.request.get('/api/process/times?flow=sales')).status(), who).toBe(403) }
})
