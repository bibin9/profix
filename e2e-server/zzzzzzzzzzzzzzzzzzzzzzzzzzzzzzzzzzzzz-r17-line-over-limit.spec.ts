import { test, expect, type Page } from '@playwright/test'
import { addItem } from './add-item'
import { pickFirst } from './first-party'

/* 17 Dec, the user's screen recording of a new purchase bill (Items, no PO): a quantity of about a trillion was caught
   ("Too large. One line can hold at most 9,999,999.") but
   1. the line still showed AED 74,750,000,000,000,000.00, and Net, VAT and Total added it in;
   2. the quantity box showed only "000000", so the user could not see what they had typed;
   3. the long amount pushed the price and net columns out of line.
   Now, on every document with lines: while a box on a line is over its limit, that line's amount is a dash and the
   window's totals wait with a note; the box widens over its neighbour while it has focus and a long number, and no
   column moves; Save stays held with the cursor on the box. Once the line is fixed, everything is back as before.
   Roles: Finance (purchase bill, bill from a PO), Sales (quotation, sales order), Owner (purchase order, invoice),
   Warehouse (transfer). Also a phone, a tablet and Arabic. */
test.use({ storageState: { cookies: [], origins: [{ origin: 'http://localhost:4100', localStorage: [{ name: 'profix.e2e.openAfterSave', value: '1' }, { name: 'profix.e2e.reportsOpen', value: '1' }, { name: 'profix.e2e.submitDrafts', value: '1' }] }] } })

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
/** the list's own New button, as a user opens the form */
const openNew = async (page: Page, route: string) => {
  await page.goto(`/#/${route}`)
  await page.locator('main button:visible').filter({ hasText: /^\s*(\+\s*)?New\b/ }).first().click()
  await expect(drawer(page)).toBeVisible({ timeout: 30_000 })
}
/** empties a box without Ctrl+A, which is the app's "Accept: save the open form" key */
const retype = async (page: Page, box: import('@playwright/test').Locator, text: string) => { await box.click(); await box.fill(''); await box.pressSequentially(text) }
const addLine = async (page: Page, sku: string) => {
  await addItem(drawer(page), sku)
  await expect(drawer(page).getByTestId(`qty-${sku}`)).toBeVisible()
}
const after = (page: Page, testid: string) => drawer(page).getByTestId(testid).evaluate(e => getComputedStyle(e, '::after').content)
const totalsNote = (page: Page) => drawer(page).locator('.totals, .paper-totals, [data-line-total]').first().evaluate(e => getComputedStyle(e, '::after').content)
const HELD = '"Totals show once every line is within its limits."'
const BIG = '1000000000000'

/** Types the user's number, then checks the line, the totals, the box and the save; fixes the line and checks again. */
async function overLimit(page: Page, o: { sku: string; net?: string; totals: boolean; save?: string; name: string; posts: RegExp }) {
  const d = drawer(page)
  const qty = d.getByTestId(`qty-${o.sku}`)
  const neighbour = d.getByTestId(`amt-${o.sku}`)
  const hasPrice = await neighbour.count() > 0
  const rest = (await qty.boundingBox())!.width
  // just over the limit first: the note shows and the table settles around it
  await retype(page, qty, '10000000')
  await expect(qty).toHaveAttribute('aria-invalid', 'true')
  const x0 = hasPrice ? (await neighbour.boundingBox())!.x : 0
  await retype(page, qty, BIG)
  await expect(qty).toHaveAttribute('aria-invalid', 'true')
  await expect(d.getByTestId('line-limit-error').first()).toContainText('Too large')
  // 2. the box widens while it has focus, enough for the whole number
  await expect(qty).toHaveClass(/line-box-grown/)
  const grown = await qty.evaluate((b: HTMLInputElement) => ({ w: b.getBoundingClientRect().width, text: (() => { const c = document.createElement('canvas').getContext('2d')!; const s = getComputedStyle(b); c.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; return c.measureText(b.value).width })() }))
  expect(grown.w).toBeGreaterThan(rest)
  expect(grown.w).toBeGreaterThan(grown.text)
  // 3. a longer number moves no column (before this fix each extra digit widened the line's amount and pushed the
  // price column across, about 120 px at this size)
  if (hasPrice) expect(Math.abs((await neighbour.boundingBox())!.x - x0)).toBeLessThan(1.5)
  // 1. the line's amount is a dash, and the totals wait
  if (o.net && !(await d.getByTestId(o.net).count())) o.net = undefined
  if (o.net) { expect(await after(page, o.net)).toBe('"—"'); expect((await d.getByTestId(o.net).boundingBox())!.width).toBeLessThan(200) }
  if (o.totals) expect(await totalsNote(page)).toBe(HELD)
  await shot(page, `r17-${o.name}-over-limit`)
  // Save is held, with the cursor on the box, and nothing is sent
  if (o.save) {
    const sent: string[] = []
    const watch = (r: import('@playwright/test').Request) => { if (r.method() === 'POST' && o.posts.test(r.url())) sent.push(r.url()) }
    page.on('request', watch)
    await d.getByTestId(o.save).click()
    await expect(qty).toBeFocused()
    await page.waitForTimeout(500)
    page.off('request', watch)
    expect(sent, 'nothing saved').toEqual([])
  }
  // leaving the box puts it back to its own width
  await qty.press('Tab')
  await expect(qty).not.toHaveClass(/line-box-grown/)
  expect(Math.abs((await qty.boundingBox())!.width - rest)).toBeLessThan(1.5)
  // fixed: the amount and the totals come back
  await qty.fill('5')
  await expect(qty).not.toHaveAttribute('aria-invalid', 'true')
  if (o.net) { expect(await after(page, o.net)).not.toBe('"—"'); await expect(d.getByTestId(o.net)).toContainText(/\d/) }
  if (o.totals) expect(await totalsNote(page)).not.toBe(HELD)
  await shot(page, `r17-${o.name}-fixed`)
}

test('Finance, purchase bill (Items, no PO), as in the recording: dash, totals wait, box widens, Save held; then saves', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.keyboard.press('F9')
  await expect(drawer(page)).toBeVisible()
  await page.getByTestId('bill-mode-items').click()
  await pickFirst(page, 'bill-items-supplier')
  await page.getByTestId('bill-wh').selectOption('WH-DXB-MAIN')
  await page.getByTestId('bill-ref').fill(`R17-${Date.now() % 100000}`)
  await addLine(page, 'LED-12'); await addLine(page, 'SWT-1G')
  await page.getByTestId('amt-LED-12').fill('74.75')
  await overLimit(page, { sku: 'LED-12', net: 'net-LED-12', totals: true, save: 'bill-save', name: 'finance-bill-items', posts: /purchase-bills/ })
  // the other line kept its amount all along
  await expect(drawer(page).getByTestId('net-SWT-1G')).toContainText(/\d/)
  await expect(drawer(page).getByTestId('net-LED-12')).toContainText('373.75')
  await expect(page.getByTestId('bill-items-total')).toContainText(/\d/)
  await page.getByTestId('bill-save').click()
  await expect(page.locator('.toast').last()).toContainText(/Bill .+ recorded/)
})

test('Finance, bill from a purchase order: the amount and the totals line wait too', async ({ page }) => {
  await signIn(page, 'layla')
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
  const post = async (path: string, data?: unknown) => { const r = await page.request.post(`/api${path}`, { data }); expect(r.ok(), await r.text()).toBe(true); return r.json() }
  const po = await post('/purchase-orders', { supplierId: 's2', wh: 'WH-DXB-MAIN', date: today, lines: [{ sku: 'TUB-T8', qty: '3', unitPrice: '11' }] })
  await post(`/purchase-orders/${po.id}/confirm`)
  await post(`/purchase-orders/${po.id}/receive`, { date: today })
  await signIn(page, 'arjun')
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'po', id: po.id }))}#/procurement/orders`)
  await expect(drawer(page)).toBeVisible({ timeout: 30_000 })
  await drawer(page).getByTestId('drawer-next').getByTestId('po-bill').click()
  const qty = drawer(page).getByTestId('bill-po-qty-TUB-T8')
  await expect(qty).toBeVisible({ timeout: 30_000 })
  await retype(page, qty, BIG)
  await expect(qty).toHaveAttribute('aria-invalid', 'true')
  await expect(qty).toHaveClass(/line-box-grown/)
  const amt = drawer(page).locator('tr', { has: page.getByTestId('bill-po-qty-TUB-T8') }).locator('td[data-line-amount]')
  expect(await amt.evaluate(e => getComputedStyle(e, '::after').content)).toBe('"—"')
  expect(await drawer(page).getByTestId('bill-po-total').evaluate(e => getComputedStyle(e, '::after').content)).toBe(HELD)
  await shot(page, 'r17-finance-bill-from-po-over-limit')
  await qty.fill('3')
  expect(await drawer(page).getByTestId('bill-po-total').evaluate(e => getComputedStyle(e, '::after').content)).not.toBe(HELD)
  await expect(drawer(page).getByTestId('bill-po-total')).toContainText('33.00')
})

test('Sales, quotation and sales order: the same on the shared line editor', async ({ page }) => {
  await signIn(page, 'aisha')
  await openNew(page, 'sales/quotations')
  await drawer(page).getByTestId('qn-customer').selectOption({ label: 'Blue Dhow Hospitality Group' })
  await addLine(page, 'LED-12')
  await overLimit(page, { sku: 'LED-12', totals: true, save: 'qn-save', name: 'sales-quotation', posts: /quotations/ })
  await page.keyboard.press('Escape')
  const discard = page.getByRole('button', { name: /^(Discard|Leave without saving|Close without saving)/ })
  if (await discard.isVisible().catch(() => false)) await discard.click()
  await openNew(page, 'sales/orders')
  await addLine(page, 'LED-12')
  await overLimit(page, { sku: 'LED-12', net: 'net-LED-12', totals: true, name: 'sales-order', posts: /sales-orders/ })
})

test('Owner, purchase order and invoice: the same', async ({ page }) => {
  await signIn(page, 'layla')
  await openNew(page, 'procurement/orders')
  await addLine(page, 'LED-12')
  await overLimit(page, { sku: 'LED-12', net: 'net-LED-12', totals: true, name: 'owner-po', posts: /purchase-orders/ })
  await page.keyboard.press('Escape')
  const discard = page.getByRole('button', { name: /^(Discard|Leave without saving|Close without saving)/ })
  if (await discard.isVisible().catch(() => false)) await discard.click()
  await openNew(page, 'sales/invoices')
  await addLine(page, 'LED-12')
  await overLimit(page, { sku: 'LED-12', net: 'net-LED-12', totals: true, name: 'owner-invoice', posts: /sales-invoices/ })
})

test('Warehouse, transfer (no prices): the box widens and goes back; nothing else changes', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/transfers'); await page.waitForLoadState('networkidle')
  await page.getByTestId('new-transfer').click()
  await addLine(page, 'LED-12')
  await overLimit(page, { sku: 'LED-12', totals: false, name: 'warehouse-transfer', posts: /transfers/ })
})

test('a tablet grows the box to the end; a phone does not grow it, and still shows the dash and the held totals', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.keyboard.press('F9')
  await page.getByTestId('bill-mode-items').click()
  await pickFirst(page, 'bill-items-supplier')
  await addLine(page, 'LED-12')
  const qty = drawer(page).getByTestId('qty-LED-12')
  await retype(page, qty, BIG)
  await expect(qty).toHaveClass(/line-box-grown/)
  expect(await qty.evaluate(b => (b as HTMLInputElement).style.marginInlineEnd)).toMatch(/^-/)
  await shot(page, 'r17-tablet-bill-over-limit')
  await qty.fill('1')
  await page.setViewportSize({ width: 390, height: 844 })
  await retype(page, qty, BIG)
  await expect(qty).toHaveAttribute('aria-invalid', 'true')
  await expect(qty).not.toHaveClass(/line-box-grown/)
  expect(await after(page, 'net-LED-12')).toBe('"—"')
  expect(await totalsNote(page)).toBe(HELD)
  await shot(page, 'r17-phone-bill-over-limit')
})

test('Arabic: the totals note is in Arabic', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.keyboard.press('F9')
  await page.getByTestId('bill-mode-items').click()
  await pickFirst(page, 'bill-items-supplier')
  await addLine(page, 'LED-12')
  // the page language as the language switch sets it (i18n.ts setLang); the note follows it
  await page.evaluate(() => { document.documentElement.lang = 'ar'; document.documentElement.dir = 'rtl' })
  await drawer(page).getByTestId('qty-LED-12').fill(BIG)
  expect(await totalsNote(page)).toBe('"تظهر المجاميع عندما تكون كل الأسطر ضمن حدودها."')
  await shot(page, 'r17-arabic-bill-over-limit')
})
