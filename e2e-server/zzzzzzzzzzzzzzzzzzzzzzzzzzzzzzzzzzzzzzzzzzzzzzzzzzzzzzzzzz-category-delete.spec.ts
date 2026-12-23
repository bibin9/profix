import { test, expect, type Page } from '@playwright/test'

/* Delete on Masters › Item Categories (22 Dec, "no delete button for item category"): a bin on every row that may go and
   Delete on the category picked, both asked once; one with anything under it, a subcategory or an item (even a switched-off
   one), has no Delete and says why, so a branch is deleted from the bottom up. As each role, in Arabic and on a phone. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string, lang: 'en' | 'ar' = 'en') => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.evaluate(l => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = l; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }, lang)
  await page.reload()
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 15_000 })
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const nodes = async (page: Page) => (await (await page.request.get('/api/item-categories')).json()).nodes as Row[]
const row = (page: Page, path: string) => page.getByTestId(`cat-${path}`)
const bin = (page: Page, path: string) => page.getByTestId(`cat-del-${path}`)
const pick = (page: Page, path: string) => row(page, path).getByRole('button', { name: path.split(' › ').pop()!, exact: true }).click()
const toast = (page: Page) => page.locator('.toast').last()
const n = String(Date.now()).slice(-5)
const open = async (page: Page, q = n) => { await page.goto('/#/inventory/categories'); await expect(page.getByTestId('cat-tree')).toBeVisible(); await page.getByTestId('cat-search').fill(q) }
/** Top › Mid › Low, made through the API. */
const tree = async (page: Page, top: string) => { const a = await post(page, '/item-categories', { name: top }); const b = await post(page, '/item-categories', { name: `Mid ${n}`, parentId: a.id }); const c = await post(page, '/item-categories', { name: `Low ${n}`, parentId: b.id }); return [a, b, c] as const }
/** Deletes Top › Mid › Low from the bottom up, each from its row. */
const up = async (page: Page, top: string) => { for (const p of [`${top} › Mid ${n} › Low ${n}`, `${top} › Mid ${n}`, top]) { await bin(page, p).click(); await page.getByTestId('cat-delete-yes').click(); await expect(row(page, p)).toHaveCount(0) } }
test.describe.configure({ mode: 'serial' })

test('Owner: with a subcategory under it there is no Delete, and it says why; from the bottom up each one goes and stays gone', async ({ page }) => {
  await signIn(page, 'layla')
  const top = `Empty ${n}`, mid = `${top} › Mid ${n}`, low = `${mid} › Low ${n}`
  await tree(page, top)
  await page.reload()
  await open(page)
  await pick(page, top)
  for (const p of [top, mid]) await expect(bin(page, p)).toHaveCount(0)
  await expect(page.getByTestId('cat-delete')).toHaveCount(0)
  await expect(page.getByTestId('cat-why-no-delete')).toContainText('it has subcategories (1)')
  await shot(page, 'cd-01-owner-subcategories-no-delete')
  await pick(page, low)
  await expect(page.getByTestId('cat-delete')).toBeVisible()
  await expect(page.getByTestId('cat-why-no-delete')).toHaveCount(0)
  await shot(page, 'cd-02-owner-empty-delete-shown')
  await page.getByTestId('cat-delete').click()
  await shot(page, 'cd-03-owner-confirm')
  await page.getByTestId('cat-delete-keep').click()
  await expect(row(page, low)).toBeVisible()
  await page.getByTestId('cat-delete').click()
  await page.getByTestId('cat-delete-yes').click()
  await expect(row(page, low)).toHaveCount(0)
  for (const p of [mid, top]) { await bin(page, p).click(); await page.getByTestId('cat-delete-yes').click(); await expect(row(page, p)).toHaveCount(0) }
  await expect(toast(page)).toContainText('deleted')
  await shot(page, 'cd-03b-owner-all-deleted')
  await page.reload()
  await open(page)
  await expect(row(page, top)).toHaveCount(0)
  const lists = await (await page.request.get('/api/list-values')).json() as Row[]
  expect(lists.filter(v => String(v.name).includes(n))).toEqual([])
})

test('Owner: a category holding an item, even switched off, has no Delete and says why; once the item moves it can go', async ({ page }) => {
  await signIn(page, 'layla')
  const top = `Used ${n}`
  const [, , low] = await tree(page, top)
  const sku = `CD${n}`
  let it = await post(page, '/items', { sku, name: `Cat delete item ${n}`, uom: 'PCS', catId: low.id })
  const put = async (d: object) => { const r = await page.request.put(`/api/items/${sku}`, { data: { name: it.name, uom: 'PCS', version: it.version, ...d } }); expect(r.status(), await r.text()).toBe(200); it = await r.json() as Row }
  for (const state of ['active', 'inactive'] as const) {
    if (state === 'inactive') await put({ catId: low.id, active: false })
    await page.reload()
    await open(page)
    for (const p of [top, `${top} › Mid ${n}`, `${top} › Mid ${n} › Low ${n}`]) {
      await expect(bin(page, p)).toHaveCount(0)
      await pick(page, p)
      await expect(page.getByTestId('cat-delete')).toHaveCount(0)
      await expect(page.getByTestId('cat-why-no-delete')).toContainText(p.includes('Low') ? 'it has items (1, inactive ones included)' : 'it has subcategories (1)')
    }
    await shot(page, `cd-04-owner-in-use-${state}`)
  }
  const other = await post(page, '/item-categories', { name: `Other ${n}` })
  await put({ catId: other.id, active: true })
  await page.reload()
  await open(page)
  await expect(bin(page, `Other ${n}`)).toHaveCount(0)
  await up(page, top)
  expect((await nodes(page)).some(x => x.path.startsWith(top))).toBe(false)
  await shot(page, 'cd-05-owner-deleted-after-move')
})

test('Owner: a switched-off subcategory still stops the delete, and the note points to Show inactive', async ({ page }) => {
  await signIn(page, 'layla')
  const top = await post(page, '/item-categories', { name: `Off ${n}` })
  const sub = await post(page, '/item-categories', { name: `Hidden ${n}`, parentId: top.id })
  expect((await page.request.put(`/api/item-categories/${sub.id}`, { data: { name: sub.name, parentId: top.id, active: false, version: sub.version } })).status()).toBe(200)
  await page.reload()
  await open(page)
  await pick(page, top.name)
  await expect(bin(page, top.name)).toHaveCount(0)
  await expect(page.getByTestId('cat-why-no-delete')).toContainText('Tick Show inactive')
  await page.getByTestId('cat-show-off').check()
  for (const p of [`${top.name} › Hidden ${n}`, top.name]) { await bin(page, p).click(); await page.getByTestId('cat-delete-yes').click(); await expect(row(page, p)).toHaveCount(0) }
})

test('Warehouse, Sharjah: deletes an empty category', async ({ page }) => {
  await signIn(page, 'yousuf')
  const top = `Store ${n}`
  await tree(page, top)
  await page.reload()
  await open(page)
  await shot(page, 'cd-06-warehouse')
  await up(page, top)
})

for (const who of ['aisha', 'arjun', 'mariam'] as const) test(`${{ aisha: 'Sales', arjun: 'Finance', mariam: 'HR' }[who]}: Delete only where the role may edit`, async ({ page }) => {
  await signIn(page, 'layla')
  const c = await post(page, '/item-categories', { name: `Role ${who} ${n}` })
  await signIn(page, who)
  const r = await page.request.get('/api/item-categories')
  const canEdit = r.status() === 200 && (await r.json()).canEdit
  await page.goto('/#/inventory/categories')
  await page.waitForLoadState('networkidle')
  if (r.status() === 200) { await page.getByTestId('cat-search').fill(n); await pick(page, c.name); await expect(page.getByTestId('cat-delete')).toHaveCount(canEdit ? 1 : 0) }
  await expect(bin(page, c.name)).toHaveCount(canEdit ? 1 : 0)
  await shot(page, `cd-07-${who}`)
  if (!canEdit) expect((await page.request.delete(`/api/item-categories/${c.id}`)).status()).toBe(403)
})

test('Owner, Arabic and a 390px phone: the bin fits, the popup is in Arabic', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla', 'ar')
  const top = `Phone ${n}`
  await tree(page, top)
  await page.reload()
  await open(page)
  await pick(page, top)
  await expect(page.getByTestId('cat-why-no-delete')).toContainText('فئات فرعية')
  const low = `${top} › Mid ${n} › Low ${n}`
  const b = (await bin(page, low).boundingBox())!
  expect(b.x).toBeGreaterThanOrEqual(0); expect(b.x + b.width).toBeLessThanOrEqual(390); expect(b.height).toBeGreaterThanOrEqual(40)
  await shot(page, 'cd-08-arabic-phone')
  await bin(page, low).click()
  await expect(page.getByTestId('cat-delete-yes')).toBeVisible()
  await shot(page, 'cd-09-arabic-phone-confirm')
  await page.getByTestId('cat-delete-keep').click()
  await up(page, top)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})
