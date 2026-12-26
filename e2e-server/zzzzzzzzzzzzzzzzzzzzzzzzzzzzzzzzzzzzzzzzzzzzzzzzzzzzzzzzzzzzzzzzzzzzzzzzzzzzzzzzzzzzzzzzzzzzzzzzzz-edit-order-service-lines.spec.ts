import { test, expect, type Page } from '@playwright/test'

/* 25 Dec: an order with a service or non-stock line had no Edit order button, even as a draft, because such a line is always
   ready to invoice. It shows until something is delivered or invoiced, and only to who may change orders. */
const PW = 'Profix-e2e-2026', T = String(Date.now() % 100000).padStart(5, '0'), SHOTS = process.env.SHOTS_DIR
type Row = Record<string, any>
const shot = async (page: Page, name: string) => { if (!SHOTS) return; await page.waitForTimeout(250); await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<Row>
const send = async (page: Page, path: string, data: object = {}) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const okToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const open = async (page: Page, docNo: string) => { await page.goto('/#/sales/orders'); await page.reload(); await page.getByRole('row', { name: new RegExp(docNo) }).first().click(); await expect(page.locator('.drawer').last()).toContainText(docNo) }

test.describe.configure({ mode: 'serial' })
let cust: Row, svc: Row, non: Row
const S = (qty = '1') => ({ sku: svc.sku, qty, unitPrice: '250' }), N = (qty = '3') => ({ sku: non.sku, qty, unitPrice: '5' }), L = (qty = '2') => ({ sku: 'LED-12', qty, unitPrice: '100' })
const order = (page: Page, lines: object[], more: object = {}) => send(page, '/sales-orders', { customerId: cust.id, wh: 'WH-AUH-MUS', date: today(), draft: true, lines, ...more })
const qtys = async (page: Page, id: string) => ((await get(page, `/sales-orders/${id}`)).lines as Row[]).map(l => [l.sku, Number(l.qty), Number(l.unitPrice)])
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage(); await signIn(page, 'layla')
  cust = await send(page, '/customers', { name: `Falcon Fit-Out ${T}`, currency: 'AED', allowedCurrencies: ['USD'], creditDays: 30 })
  svc = await send(page, '/items', { name: `Site survey ${T}`, uom: 'PCS', kind: 'service', salePrice: '250' })
  non = await send(page, '/items', { name: `Cable ties ${T}`, uom: 'PCS', kind: 'nonstock', salePrice: '5' })
  await page.close()
})

test('sales: a draft with only a service, only a non-stock item, or a mix is edited and stays a draft', async ({ page }) => {
  await signIn(page, 'aisha')
  const cases: [string, object[], string, string][] = [['service', [S()], svc.sku, '2'], ['nonstock', [N()], non.sku, '7'], ['mixed', [L(), S(), N()], 'LED-12', '4']]
  for (const [i, [name, lines, sku, qty]] of cases.entries()) {
    const so = await order(page, lines); await open(page, so.docNo); await expect(page.getByTestId('so-amend')).toBeVisible(); await shot(page, `0${i * 2 + 1}-sales-draft-${name}`)
    await page.getByTestId('so-amend').click(); await page.getByTestId(`qty-${sku}`).fill(qty); await shot(page, `0${i * 2 + 2}-sales-draft-${name}-edit`)
    await page.getByTestId('so-amend-save').click(); await okToast(page, 'still a draft')
    const now = await get(page, `/sales-orders/${so.id}`); expect(now.status).toBe('draft'); expect(Number((now.lines as Row[]).find(l => l.sku === sku)!.qty)).toBe(Number(qty)); expect(now.lines).toHaveLength(lines.length)
    await expect(page.getByTestId('so-amend')).toBeVisible()
  }
})

test('sales: a confirmed order with a service line is edited too, in its own currency', async ({ page }) => {
  await signIn(page, 'aisha'); const so = await order(page, [L(), S()], { fx: { currency: 'USD', rate: '3.7' } }); await send(page, `/sales-orders/${so.id}/confirm`)
  await open(page, so.docNo); await page.getByTestId('so-amend').click(); await expect(page.getByTestId('so-currency-kept')).toContainText('USD 3.7')
  await page.getByTestId('qty-LED-12').fill('3'); await shot(page, '07-sales-confirmed-edit'); await page.getByTestId('so-amend-save').click(); await okToast(page, 'changed and confirmed again')
  expect(await qtys(page, so.id)).toEqual([['LED-12', 3, 100], [svc.sku, 1, 250]]); expect((await get(page, `/sales-orders/${so.id}`)).currency).toBe('USD')
})

test('owner, Dubai: the button goes once a part is delivered, or the service is invoiced', async ({ page }) => {
  await signIn(page, 'layla'); const wh = 'WH-DXB-MAIN'
  const a = await order(page, [L('4'), S()], { wh }); await send(page, `/sales-orders/${a.id}/confirm`); await open(page, a.docNo); await expect(page.getByTestId('so-amend')).toBeVisible()
  await send(page, `/sales-orders/${a.id}/deliver`, { lines: [{ lineNo: 1, qty: '1' }] }); await open(page, a.docNo); await expect(page.getByTestId('so-amend')).toHaveCount(0); await shot(page, '08-owner-part-delivered')
  const b = await order(page, [L('4'), S('2')], { wh }); await send(page, `/sales-orders/${b.id}/confirm`); await send(page, `/sales-orders/${b.id}/invoice`, { lines: [{ lineNo: 2, qty: '1' }] })
  await open(page, b.docNo); await expect(page.getByTestId('so-amend')).toHaveCount(0); await shot(page, '09-owner-service-part-invoiced')
  const c = await order(page, [S()], { wh }); await send(page, `/sales-orders/${c.id}/cancel`); await open(page, c.docNo); await expect(page.getByTestId('so-amend')).toHaveCount(0)
})

test('finance and the storekeeper do not get the button', async ({ page }) => {
  await signIn(page, 'layla'); const so = await order(page, [L(), S()], { wh: 'WH-SHJ' })
  for (const [i, who] of (['arjun', 'yousuf'] as const).entries()) { await signIn(page, who); await open(page, so.docNo); await expect(page.getByTestId('so-amend')).toHaveCount(0); await shot(page, `1${i}-${who}-no-edit`) }
})

test('on a phone the button is there', async ({ page }) => {
  await signIn(page, 'aisha'); const so = await order(page, [S()]); await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/#/sales/orders'); await page.reload(); await page.getByText(so.docNo).first().click(); await expect(page.getByTestId('so-amend')).toBeVisible(); await shot(page, '12-phone-draft-service')
})
