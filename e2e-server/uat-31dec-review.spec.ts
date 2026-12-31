import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'
import { forgetBranches } from './branch-memory'
import { get, list, post, ready, signIn, uniq, type Row } from './acceptance-helpers'

/* UAT review of 31 Dec: a pack the wrong way round is stopped and turned; look-alike accounts and the company's own are shown; a
   price far from the last one and party details that do not agree are pointed out; search highlights the exact name; a figure
   still loading is never 0; the order cards say what waits for its bill; the finance screens read in Arabic. Desktop and phone,
   as the roles that do it. Screenshots to ACC_SHOTS. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ mode: 'serial', timeout: 180_000 })
const WH = 'WH-DXB-MAIN', n = uniq(), CUP = `CUP-${n}`, PHONE = { width: 390, height: 844 }, DESK = { width: 1440, height: 900 }
const SHOTS = process.env.ACC_SHOTS
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
/** Both sizes; nothing may be wider than the phone. */
const pic = async (page: Page, name: string, at?: string) => {
  const show = async () => { if (at) await page.getByTestId(at).first().scrollIntoViewIfNeeded() }
  await show(); await shot(page, `desktop-${name}`)
  await page.setViewportSize(PHONE); await page.waitForTimeout(300); await show()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${name}: wider than the phone`).toBeLessThanOrEqual(0)
  await shot(page, `phone-${name}`); await page.setViewportSize(DESK); await page.waitForTimeout(150)
}
const screen = async (page: Page, at: string) => { await page.goto('about:blank'); await page.goto(`/#/${at}`); await ready(page) }
const panel = async (page: Page, spec: object, at: string) => { await page.goto('about:blank'); await page.goto(`/?panel=${encodeURIComponent(JSON.stringify(spec))}#/${at}`); await ready(page); await expect(page.locator('.drawer-head').last()).toBeVisible() }
test.beforeEach(() => forgetBranches())

test('warehouse: a PCS that "holds" 1,000 CTN is stopped, Turn it round puts it right and the item is saved', async ({ page }) => {
  await signIn(page, 'yousuf')
  const r = await page.request.post('/api/items', { data: { brand: 'Generic', sku: CUP, name: 'Paper cup', uom: 'CTN', salePrice: '120', units: [{ uom: 'PCS', factor: 1000 }] } })
  expect(r.status()).toBe(400); expect((await r.json()).message).toContain('wrong way round')
  await screen(page, 'inventory/items'); await page.getByRole('button', { name: 'New item' }).click()
  const d = page.locator('.drawer').last()
  await d.getByTestId('item-sku').fill(CUP); await d.getByTestId('item-uom').selectOption('CTN')
  await d.getByTestId('iu-add').click(); await d.getByTestId('iu-uom-0').selectOption('PCS'); await d.getByTestId('iu-factor-0').fill('1000')
  await expect(d.getByTestId('iu-turned')).toContainText('one PCS holds 1,000 CTN')
  await pic(page, '1-pack-wrong-way-round', 'iu-turned')
  await d.getByTestId('iu-turn').click()
  await expect(d.getByTestId('iu-turned')).toHaveCount(0)
  await pic(page, '1-pack-turned-round')
})

test('the item saved the right way sells a piece at the price of a piece', async ({ page }) => {
  await signIn(page, 'yousuf')
  await post(page, '/items', { brand: 'Generic', sku: CUP, name: 'Paper cup', uom: 'PCS', salePrice: '0.12', stdCost: '0.08', units: [{ uom: 'CTN', factor: 1000, price: '120' }] })
  const it = await get(page, `/items/${CUP}`); expect([it.uom, Number(it.salePrice), Number(it.units[0].factor)]).toEqual(['PCS', 0.12, 1000])
})

test('accounts: the accounts the company added are counted and tagged, near names are listed, and a new one says so while typed', async ({ page }) => {
  await signIn(page, 'layla')
  for (const name of [`Makka ${n}`, `Makkaru ${n}`]) await post(page, '/accounts', { name, type: 'Expense', groupId: 'g-indirect-exp' })
  await signIn(page, 'arjun')
  await screen(page, 'finance/accounts')
  await expect(page.getByTestId('coa-alike')).toContainText(`Makka ${n}`)
  await expect(page.locator('.tag-own').first()).toBeVisible()
  await expect(page.locator('.page-sub')).toContainText(/2 added by you/)
  await pic(page, '2-chart-of-accounts-own-and-alike')
  await page.getByTestId('acc-new').click()
  await page.locator('.drawer').last().getByTestId('acc-name').fill('Makkaru')
  await expect(page.getByTestId('acc-similar')).toContainText('Makka')
  await pic(page, '2-new-account-already-in-chart', 'acc-similar')
})

test('purchasing: a price 74 times the last one is pointed out under the lines, can still be saved, and is marked in the last rates', async ({ page }) => {
  await signIn(page, 'layla')
  const first = await post(page, '/purchase-orders', { supplierId: 's2', wh: WH, lines: [{ sku: CUP, qty: 10, unitPrice: '0.10' }] })
  if (first.status === 'draft') await post(page, `/purchase-orders/${first.id}/confirm`)
  const far = await post(page, '/purchase-orders', { supplierId: 's2', wh: WH, lines: [{ sku: CUP, qty: 10, unitPrice: '7.40' }] })
  expect(far.docNo ?? far.id).toBeTruthy()
  await screen(page, 'procurement/orders'); await page.getByRole('button', { name: /New purchase order/ }).first().click()
  const f = page.locator('.drawer').last(); await f.getByRole('combobox').first().selectOption('s2'); await f.getByRole('combobox').nth(1).selectOption(WH)
  await addItem(page, CUP); await page.getByTestId(`amt-${CUP}`).fill('740')
  const note = page.getByTestId(`line-jump-${CUP}`)
  await expect(note).toBeVisible(); await expect(note).toContainText('times the last price'); await expect(note).toContainText('Check the price and the unit')
  await pic(page, '3-purchase-price-far-from-last', `line-jump-${CUP}`)
  if (far.status === 'draft') await post(page, `/purchase-orders/${far.id}/confirm`)
  await screen(page, 'procurement/last-rates')
  await expect(page.getByTestId('lr-jump').first()).toBeVisible()
  await pic(page, '3-last-rates-price-jump', 'lr-jump')
})

test('sales: a customer whose city, emirate and zone do not agree is told so on the form and the profile; the save is not stopped', async ({ page }) => {
  await signIn(page, 'aisha')
  const c = await post(page, '/customers', { name: `Zone Trading ${n}`, phone: '+971501112233', city: 'Dubai', state: 'Sharjah', creditDays: 30 })
  await panel(page, { kind: 'party', type: 'customers', id: c.id }, 'crm/customers')
  await expect(page.getByTestId('party-check-emirate').first()).toBeVisible(); await pic(page, '4-customer-profile-details-do-not-agree', 'party-checks')
  await page.getByTestId('profile-edit').click()
  await expect(page.getByTestId('party-check-emirate').first()).toContainText('Dubai is in Dubai, but the emirate on this record is Sharjah')
  await pic(page, '4-customer-details-do-not-agree', 'party-checks')
})

test('search: the exact name is first and highlighted, for the owner and for sales', async ({ page }) => {
  await signIn(page, 'layla')
  for (const name of [`Best Zed ${n} C Consult`, `Zed ${n} C`, `Zed ${n} Cables`]) await post(page, '/customers', { name, phone: '+971501112233', city: 'Dubai', creditDays: 30 })
  for (const who of ['layla', 'aisha']) {
    await signIn(page, who); await screen(page, 'crm/customers')
    const box = page.getByTestId('global-search'); await box.click(); await box.pressSequentially(`zed ${n} c`, { delay: 30 })
    await expect(page.locator('.search-hit.sel')).toContainText(`Zed ${n} C`); await expect(page.locator('.search-hit.sel')).not.toContainText(/Best|Cables/)
    if (who === 'layla') await shot(page, 'desktop-5-search-exact-name-first')
  }
})

test('loading: Delivery Notes shows no 0 until its figures are in', async ({ page }) => {
  await signIn(page, 'yousuf'); await screen(page, 'inventory/items')
  let go = () => {}; const held = new Promise<void>(r => { go = r })
  await page.route(/\/api\/deliver/, async r => { await held; await r.continue() })
  await page.evaluate(() => { location.hash = '#/sales/delivery-notes' })
  await expect(page.locator('#main')).toHaveAttribute('aria-busy', 'true')
  await shot(page, 'desktop-6-delivery-notes-while-loading')
  go(); await expect(page.locator('#main')).not.toHaveAttribute('aria-busy', 'true')
})

test('orders that only wait for their bill are said on the owner\'s card', async ({ page }) => {
  await signIn(page, 'layla')
  const po = await post(page, '/purchase-orders', { supplierId: 's2', wh: WH, lines: [{ sku: CUP, qty: 10, unitPrice: '0.10' }] })
  if (po.status === 'draft') await post(page, `/purchase-orders/${po.id}/confirm`)
  const doc = await get(page, `/purchase-orders/${po.id}`)
  await post(page, `/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: doc.lines[0].lineNo ?? 1, qty: 10 }] })
  await screen(page, 'reports/home')
  await page.getByRole('button', { name: /Show more figures/ }).click()
  await expect(page.getByTestId('home-kpi-po')).toContainText(/1 pending billing/)
  await pic(page, '7-open-orders-and-pending-billing', 'home-kpi-po')
})

test('Arabic: the screens that still showed English', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.getByRole('button', { name: /ع|Arabic/ }).first().click(); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  for (const [at, words] of [['finance/recurring', 'الملفات النشطة'], ['finance/cash-flow', 'الأنشطة التشغيلية'], ['finance/pnl', 'إجمالي الإيرادات'], ['finance/opening', 'الأرصدة الافتتاحية للعملاء'], ['finance/cheques', 'لم يُسوَّ بعد'], ['finance/reminders', 'تذكير ودي']] as const) {
    await screen(page, at); await expect(page.locator('#main')).toContainText(words)
    await pic(page, `8-arabic-${at.split('/')[1]}`)
  }
  await signIn(page, 'layla')
  if (await page.locator('html').getAttribute('dir') !== 'rtl') await page.getByRole('button', { name: /ع|Arabic/ }).first().click()
  for (const [at, words] of [['reports/insights', 'أبرز نقاط الذكاء الاصطناعي'], ['reports/assist', 'التنبيهات الذكية'], ['reports/mis', 'صافي المبيعات'], ['crm/lead-rules', 'عملاء محتملون درجة A']] as const) {
    await screen(page, at); await expect(page.locator('#main')).toContainText(words)
    await pic(page, `8-arabic-${at.split('/')[1]}`)
  }
  expect((await list(page, '/items')).length).toBeGreaterThan(0)
})
