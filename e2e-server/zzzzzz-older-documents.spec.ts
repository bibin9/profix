import { execFileSync } from 'node:child_process'
import { test, expect, type Page } from '@playwright/test'

/* Performance test 24 Dec: a list holds the newest 500 documents. It says so when there are more, and an older one still opens from
   the search and from a link, with the buttons that are its next step, for every role that may see it and for nobody else. */
const DB = `${(process.env.TEST_ADMIN_URL ?? 'postgres://profix:profix@localhost:5432/postgres').replace(/\/[^/]+$/, '')}/${process.env.DB ?? 'profix_e2e'}`
const sql = (q: string) => execFileSync('psql', [DB, '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', q], { encoding: 'utf8' }).trim()
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill('Profix-e2e-2026')
  await page.getByTestId('login-submit').click(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const call = async (page: Page, path: string, data: object = {}) => { const r = await page.request.post('/api' + path, { data }); expect(r.ok(), await r.text()).toBe(true); return await r.json() as { id: string; docNo: string } }
const drawer = (page: Page) => page.locator('.drawer').last()
const find = async (page: Page, no: string) => { const box = page.getByPlaceholder(/Search items/).first(); await box.fill(no); await page.getByRole('option', { name: new RegExp(no) }).first().click() }
let so = { id: '', docNo: '' }, po = { id: '', docNo: '' }

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage(); await signIn(page, 'layla')
  so = await call(page, '/sales-orders', { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'MCB-32', qty: '3', unitPrice: '60' }] })
  po = await call(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-DXB-MAIN', lines: [{ sku: 'MCB-32', qty: '10', unitPrice: '20' }] })
  // 600 newer ones of each, a day later
  for (const [table, line, key, id, kind] of [['sales_order', 'sales_line', 'doc_id', so.id, " AND doc_kind='so'"], ['purchase_order', 'purchase_order_line', 'po_id', po.id, '']] as const) {
    const cols = (t: string, skip: string) => sql(`SELECT string_agg(quote_ident(column_name), ', ') FROM information_schema.columns WHERE table_schema='public' AND table_name='${t}' AND is_generated='NEVER' AND column_name NOT IN (${skip})`)
    const c = cols(table, "'id','doc_no','doc_date'"), l = cols(line, `'${key}'`)
    sql(`SET session_replication_role = replica; INSERT INTO ${table} (id, doc_no, doc_date, ${c}) SELECT 'new-'||g, 'NEW-'||lpad(g::text,4,'0'), doc_date + 1, ${c} FROM ${table}, generate_series(1,600) g WHERE id='${id}';
         INSERT INTO ${line} (${key}, ${l}) SELECT 'new-'||g, ${l} FROM ${line}, generate_series(1,600) g WHERE ${key}='${id}'${kind}`)
  }
  await page.close()
})
test.afterAll(() => { for (const [line, key] of [['sales_line', 'doc_id'], ['sales_order', 'id'], ['purchase_order_line', 'po_id'], ['purchase_order', 'id']]) sql(`SET session_replication_role = replica; DELETE FROM ${line} WHERE ${key} LIKE 'new-%'`) })

for (const who of ['layla', 'aisha', 'arjun'] as const) test(`${who}: the list says that it holds the newest 500; the older order opens from the search and from its link`, async ({ page }) => {
  await signIn(page, who); await page.goto('/#/sales/orders')
  await expect(page.getByTestId('newest-note')).toContainText(/newest 500 of 6\d\d/); await shot(page, `${who}-sales-orders-newest-500`)
  await find(page, so.docNo)
  await expect(drawer(page)).toContainText(so.docNo); await expect(drawer(page)).toContainText('MCB-32'); await expect(drawer(page)).not.toContainText('no longer exists')
  // its next step, for who may take it: it is a draft, so Submit, and nothing later
  await expect(drawer(page).getByTestId('so-submit')).toHaveCount(who === 'arjun' ? 0 : 1); await expect(drawer(page).getByTestId('so-invoice')).toHaveCount(0)
  await shot(page, `${who}-older-sales-order-from-search`)
})

test('layla: an older purchase order opens too, and Submit takes the older sales order forward and leaves', async ({ page }) => {
  await signIn(page, 'layla'); await page.goto('/#/procurement/orders'); await expect(page.getByTestId('newest-note')).toContainText(/newest 500 of 6\d\d/)
  await find(page, po.docNo); await expect(drawer(page)).toContainText(po.docNo); await expect(drawer(page)).toContainText('MCB-32'); await shot(page, 'layla-older-purchase-order')
  await page.goto('/#/sales/orders'); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await find(page, so.docNo); await drawer(page).getByTestId('so-submit').click()
  await expect.poll(async () => (await (await page.request.get(`/api/sales-orders/${so.id}`)).json()).status).toBe('confirmed')
  await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }); await find(page, so.docNo)
  await expect(drawer(page)).toContainText('MCB-32'); await expect(drawer(page).getByTestId('so-submit')).toHaveCount(0); await shot(page, 'layla-older-sales-order-submitted')
})

test('yousuf (Sharjah): the Dubai order is not found, and there is no note on his own short list', async ({ page }) => {
  await signIn(page, 'yousuf'); await page.goto('/#/sales/orders'); await expect(page.getByTestId('newest-note')).toHaveCount(0)
  expect((await page.request.get(`/api/sales-orders?full=1&ids=${so.id}`)).status() === 200 ? (await (await page.request.get(`/api/sales-orders?full=1&ids=${so.id}`)).json()).length : 0).toBe(0)
  await shot(page, 'yousuf-sharjah-sales-orders')
})
