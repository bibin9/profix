import { test, expect, type Page } from '@playwright/test'

/* UAT 17 Dec ("can we keep left alignment?", "only for txn screens"): quantity columns on transaction screens are
   left-aligned, the same as the line grid; money stays right-aligned. Checked on a purchase order, receiving against
   it and the bill made from it. */
// written before Save then Submit (BR-104 stage 3): Save and Submit in one step, as before; no other saved settings
test.use({ storageState: { cookies: [], origins: [{ origin: 'http://localhost:4100', localStorage: [{ name: 'profix.e2e.submitDrafts', value: '1' }] }] } })

const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 30_000 })
}
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const api = async <T = Row,>(page: Page, method: 'GET' | 'POST', path: string, data?: unknown) => {
  const r = method === 'GET' ? await page.request.get(`/api${path}`) : await page.request.post(`/api${path}`, { data })
  expect(r.ok(), `${method} ${path}: ${await r.text()}`).toBeTruthy()
  return await r.json() as T
}
const press = async (page: Page, key: string) => { await expect(async () => { if (!await page.locator('.drawer').count()) await page.keyboard.press(key); await expect(drawer(page)).toBeVisible({ timeout: 1500 }) }).toPass({ timeout: 15_000 }) }
/** The saved document is not opened over the form: no panel is left, the address is its list, and the toast names it. */
const align = (page: Page, sel: string) => drawer(page).locator(sel).first().evaluate(e => getComputedStyle(e).textAlign)
const left = ['start', 'left'], right = ['end', 'right']

test('Owner: PO, receive now and bill from the PO show quantities on the left and money on the right', async ({ page }) => {
  await signIn(page, 'layla')
  const po = await api(page, 'POST', '/purchase-orders', { supplierId: 's2', wh: 'WH-DXB-MAIN', date: today(), lines: [{ sku: 'TUB-T8', qty: '3', unitPrice: '11' }, { sku: 'SWT-1G', qty: '12', unitPrice: '4' }] })
  await api(page, 'POST', `/purchase-orders/${po.id}/confirm`)
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'po', id: po.id }))}#/procurement/orders`)
  await expect(drawer(page)).toBeVisible({ timeout: 30_000 })
  const t = 'table[data-qcols]'
  await expect(drawer(page).locator(t).first()).toBeVisible()
  expect(left).toContain(await align(page, `${t} th:nth-child(4)`))   // Ordered
  expect(left).toContain(await align(page, `${t} tbody td:nth-child(4)`))
  expect(left).toContain(await align(page, `${t} th:nth-child(6)`))   // Remaining
  expect(right).toContain(await drawer(page).locator(`${t} th`, { hasText: 'Unit cost' }).first().evaluate(e => getComputedStyle(e).textAlign))
  await shot(page, 'qty-left-01-po-view')
  await drawer(page).getByTestId('drawer-next').getByTestId('po-receive').click()
  await expect(drawer(page).getByTestId('po-receive-SWT-1G')).toBeVisible()
  expect(left).toContain(await drawer(page).getByTestId('po-receive-SWT-1G').evaluate(e => getComputedStyle(e).textAlign))
  expect(left).toContain(await align(page, 'th.qty-col'))
  await shot(page, 'qty-left-02-po-receive-now')
  // the goods receipt review shows its quantities on the left too, the cost on the right
  const rv = page.getByTestId('review-lines')
  await expect(rv).toBeVisible()
  expect(left).toContain(await rv.locator('th:nth-child(4)').evaluate(e => getComputedStyle(e).textAlign))
  expect(left).toContain(await rv.locator('tbody td:nth-child(7) input').first().evaluate(e => getComputedStyle(e).textAlign))
  expect(right).toContain(await rv.locator('th:nth-child(8)').evaluate(e => getComputedStyle(e).textAlign))
  await shot(page, 'qty-left-02b-receipt-review')
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText('Goods received')
  await drawer(page).getByTestId('drawer-next').getByTestId('po-bill').click()
  await expect(drawer(page).getByTestId('bill-po-qty-SWT-1G')).toBeVisible()
  expect(left).toContain(await drawer(page).getByTestId('bill-po-qty-SWT-1G').evaluate(e => getComputedStyle(e).textAlign))
  expect(right).toContain(await drawer(page).getByTestId('bill-po-price-SWT-1G').evaluate(e => getComputedStyle(e).textAlign))
  await shot(page, 'qty-left-03-bill-from-po')
})
