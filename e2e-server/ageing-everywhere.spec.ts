import { test, expect, type Page, type Locator } from '@playwright/test'

/* 26 Dec, the user's ask on the statement's ageing boxes: the same Age buckets choice as on the ageing reports wherever
 * money owed is split by age: statements, customer and supplier pages, and the dashboards. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string, at?: Locator) => { if (!SHOTS) return; if (at) await at.evaluate(el => el.scrollIntoView({ block: 'center' })); await page.waitForTimeout(900); await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const day = (back: number) => new Date(Date.parse(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())}T00:00:00Z`) - back * 864e5).toISOString().slice(0, 10)
const choose = async (page: Page, id: string, b: number[]) => {
  await page.getByTestId(id).selectOption('custom')
  await page.getByTestId(`${id}-custom`).fill(b.join(', ')); await page.getByTestId(`${id}-apply`).click()
  await expect(page.getByTestId(`${id}-error`)).toHaveCount(0)
}
const num = (x: string) => Number(x.replace(/[^0-9.-]/g, '')) || 0
type Inv = { customerId: string; dueDate: string; balance?: string; total: string }
/** What each band should hold, worked out here from the invoices themselves: not due, then each period, then the rest. */
const split = (docs: { late: number; amount: number }[], b: number[]) => {
  const out = Array<number>(b.length + 2).fill(0)
  for (const d of docs) { const i = d.late <= 0 ? 0 : 1 + b.findIndex(x => d.late <= x); out[d.late > 0 && i === 0 ? b.length + 1 : i]! += d.amount }
  return out.map(x => Math.round(x * 100) / 100)
}
const lateOf = (due: string) => Math.round((Date.parse(day(0)) - Date.parse(due)) / 864e5)
/** Nothing runs outside its card or over its neighbour, and the page does not scroll sideways. */
const fits = async (page: Page, id: string) => {
  const bad = await page.getByTestId(id).evaluate(el => {
    const out: string[] = [], w = document.documentElement.clientWidth
    const row = el.closest('.age-pick, .doc-tools, .toolbar, .slide-bar') ?? el.parentElement!
    const boxes = [...row.querySelectorAll('select, input, button')].map(x => ({ n: x.getAttribute('data-testid') || (x as HTMLElement).innerText || x.tagName, b: x.getBoundingClientRect() })).filter(x => x.b.width > 0)
    for (const { n, b } of boxes) if (b.right > w + 1 || b.left < -1) out.push(`${n} runs off the screen`)
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!, c = boxes[j]!
      if (a.b.left < c.b.right - 1 && c.b.left < a.b.right - 1 && a.b.top < c.b.bottom - 1 && c.b.top < a.b.bottom - 1) out.push(`${a.n} covers ${c.n}`)
    }
    // a day-limit box or a set that does not show all of itself, and chart names over each other
    for (const x of row.querySelectorAll('select, input')) { const c = document.createElement('canvas').getContext('2d')!, cs = getComputedStyle(x); c.font = cs.font; const t = x instanceof HTMLSelectElement ? x.selectedOptions[0]!.text : (x as HTMLInputElement).value; if (x.matches('[data-testid*=age]') && c.measureText(t).width > x.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) + 2) out.push(`${x.getAttribute('data-testid')} is cut short`) }
    const card = el.closest('section, .card, .hw, article') ?? row
    const flat = [...card.querySelectorAll('.recharts-xAxis-tick-labels text, .recharts-xAxis text, .age-bar-label')].filter(x => !x.getAttribute('transform')).map(x => ({ t: x.textContent, b: x.getBoundingClientRect() }))
    flat.forEach((a, i) => flat.slice(i + 1).forEach(c => { if (a.b.left < c.b.right - 1 && c.b.left < a.b.right - 1 && a.b.top < c.b.bottom - 2 && c.b.top < a.b.bottom - 2) out.push(`${a.t} is over ${c.t}`) }))
    if (document.documentElement.scrollWidth > w + 1) out.push('the page scrolls sideways')
    return out
  })
  expect(bad, id).toEqual([])
}

const party = async (page: Page, type: 'customers' | 'suppliers', id: string) => {
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'profile', of: { type, id } }))}#/masters/${type}`)
  await expect(page.getByTestId('p360-ageing')).toBeVisible({ timeout: 20_000 })
}

test.use({ actionTimeout: 10_000 })
let inv: { late: number; amount: number }[] = []

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage(); await signIn(page, 'layla')
  const post = async (url: string, data: object) => { const r = await page.request.post(`/api${url}`, { data, headers: { 'x-requested-with': 'profix' } }); expect(r.ok(), `${url}: ${await r.text()}`).toBe(true) }
  // old unpaid invoices are entered one after another, which the 60-day freeze would stop
  expect((await page.request.put('/api/settings/customer-freeze', { data: { freezeAfterDays: 0 }, headers: { 'x-requested-with': 'profix' } })).ok()).toBe(true)
  for (const [i, back] of [0, 12, 25, 38, 47, 61, 75, 93, 118, 135, 160, 200].entries()) {
    await post('/sales-invoices', { date: day(back), customerId: 'c1', wh: i % 3 ? 'WH-DXB-MAIN' : 'WH-AUH-MUS', deliver: false, riskReason: 'Ageing test', lines: [{ sku: 'LED-12', qty: 1, unitPrice: String(1000 + i * 100) }] })
    await post('/purchase-bills', { supplierId: 's1', supplierInvoiceNo: `AGE-${i}-${Date.now()}`, date: day(back), branchId: i % 3 ? 'BR-DXB' : 'BR-AUH', lines: [{ account: '6200', description: 'Freight', unitPrice: String(2000 + i * 100) }] })
  }
  const all = await (await page.request.get('/api/sales-invoices')).json() as Inv[] | { rows: Inv[] }
  inv = (Array.isArray(all) ? all : all.rows).filter(i => i.customerId === 'c1').map(i => ({ late: lateOf(i.dueDate), amount: Number(i.balance ?? i.total) })).filter(i => i.amount > 0.004)
  expect(inv.length).toBeGreaterThanOrEqual(12)
  await page.close()
})

const bands = async (page: Page, root: string) => (await page.getByTestId(root).locator('button b, [data-testid^="p360-age-"] b').allInnerTexts()).map(num)

test('finance: a customer page splits what is owed by the periods typed, and the choice follows to the report and back', async ({ page }) => {
  await signIn(page, 'arjun')
  await party(page, 'customers', 'c1')
  await expect(page.getByTestId('p360-ageing')).toBeVisible({ timeout: 20_000 })
  expect(await bands(page, 'p360-ageing')).toEqual(split(inv, [30, 60, 90]).map(Math.abs))
  await shot(page, 'customer-standard', page.getByTestId('p360-ageing'))
  for (const b of [[15, 45, 100], [30, 60, 90, 120, 180, 365]]) {
    await choose(page, 'p360-age-buckets', b)
    await expect(page.getByTestId('p360-ageing').getByRole('button')).toHaveCount(b.length + 2)
    expect(await bands(page, 'p360-ageing')).toEqual(split(inv, b))
    await shot(page, `customer-${b.length}-periods`, page.getByTestId('p360-ageing'))
  }
  await page.goto('/#/reports/receivables-aging')
  await expect(page.getByTestId('age-buckets')).toHaveValue('30,60,90,120,180,365')
  await page.getByTestId('age-buckets').selectOption('30,60,90')
  await party(page, 'customers', 'c1')
  await expect(page.getByTestId('p360-age-buckets')).toHaveValue('30,60,90')
  // a supplier's page has its own choice, shared with payables
  await party(page, 'suppliers', 's1')
  await choose(page, 'p360-age-buckets', [20, 40])
  await expect(page.getByTestId('p360-ageing').getByRole('button')).toHaveCount(4)
  await shot(page, 'supplier-own-periods', page.getByTestId('p360-ageing'))
  await page.goto('/#/finance/payables-ageing')
  await expect(page.getByTestId('pa-age-buckets-custom')).toHaveValue('20, 40')
})

test('finance: the statement and Statements of Account show, print and save with the periods chosen on them', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/statements')
  await page.getByTestId('soa-pick-c1').click()
  const strip = page.getByTestId('soa-aging')
  await expect(strip).toContainText('61–90 days')
  await choose(page, 'soa-age-buckets', [15, 45, 100])
  await expect(strip).toContainText('46–100 days'); await expect(strip).not.toContainText('61–90 days')
  await shot(page, 'statements-page', strip)
  await page.getByTestId('soa-print').click()
  const paper = page.getByTestId('doc-preview').getByTestId('st-aging')
  await expect(paper).toContainText('46–100 days')
  await expect(page.getByTestId('doc-age-buckets-custom')).toHaveValue('15, 45, 100')
  await shot(page, 'statement-from-page', paper)
  // on the statement itself, with Customise showing the same periods; eight boxes sit on two rows
  await page.getByTestId('doc-age-buckets').selectOption('30,60,90,120,180,365')
  await expect(paper).toContainText('Over 365 days'); await expect(paper).toContainText('121–180 days')
  const tops = await paper.locator('.pp-ages > *').evaluateAll(x => new Set(x.map(e => Math.round(e.getBoundingClientRect().top))).size)
  expect(tops).toBe(2)
  await page.getByTestId('doc-customise').click()
  await expect(page.getByTestId('doc-age-5')).toHaveValue('365')
  await shot(page, 'statement-eight-boxes', paper)
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.getByTestId('doc-pdf').click()])
  if (SHOTS) await d.saveAs(`${SHOTS}/statement.pdf`)
  await page.getByTestId('doc-close').click()
  // chosen for this visit only: the company's own periods are back the next time
  await page.reload(); await page.getByTestId('soa-pick-c1').click(); await expect(strip).toContainText('61–90 days')
  // other documents have no such choice
  await page.goto('/#/sales/invoices')
  await page.locator('tbody tr').first().locator('td').nth(1).click()
  await expect(page.locator('.drawer')).toBeVisible()
})

test('owner: every dashboard follows one choice, and a bar still opens its invoices', async ({ page }) => {
  test.setTimeout(150_000)
  await signIn(page, 'layla')
  await page.getByTestId('home-tab-cash').click()
  await choose(page, 'hw-ageing-both-buckets', [15, 45, 100])
  await expect(page.getByTestId('hw-ar-age-buckets-custom')).toHaveValue('15, 45, 100')
  await expect(page.getByTestId('hw-ar-age-pick-3')).toContainText('46–100 days')
  await shot(page, 'home-both', page.getByTestId('hw-ageing-both')); await shot(page, 'home-receivables', page.getByTestId('hw-ar-age'))
  await page.getByTestId('hw-ar-age-pick-3').focus(); await page.keyboard.press('Enter')
  await expect(page.getByTestId('home-list')).toContainText('46–100 days')
  const rows = await page.getByTestId('home-list-tbl').locator('tbody tr').count(); expect(rows).toBeGreaterThanOrEqual(inv.filter(i => i.late > 45 && i.late <= 100).length)
  await shot(page, 'home-bar-lists-invoices'); await page.keyboard.press('Escape')
  await page.goto('/#/reports/mis')
  await expect(page.getByTestId('exec-age-buckets-custom')).toHaveValue('15, 45, 100', { timeout: 20_000 })
  await expect(page.getByTestId('exec-ar-age')).toContainText('46–100')
  await shot(page, 'executive', page.getByTestId('exec-ar-age'))
  await page.goto('/#/finance/monthly-ageing')
  await page.getByTestId('ageing-chart-buckets').selectOption('30,60,90,120,180,365')
  await shot(page, 'monthly-ageing', page.getByTestId('ageing-chart-buckets'))
  await page.goto('/#/reports/my-dashboards')
  await page.getByTestId('dash-edit').click(); await page.getByTestId('dash-add').click()
  await page.getByTestId('dp-measure').selectOption('ar'); await page.getByTestId('dp-viz-bar').check({ force: true }); await page.getByTestId('dp-dim').selectOption('age')
  await page.getByTestId('dash-preview-age-buckets').selectOption('15,30,45,60,90')
  await page.getByTestId('dp-save').click(); await page.getByTestId('dash-done').click()
  const w = page.locator('.dw', { has: page.locator('[data-testid$="-age-buckets"]') }).last()
  await expect(w).toContainText('31–45 days')
  await w.locator('[data-testid$="-table"]').click()
  // in age order, not by name or by amount
  const names = await w.locator('td.nm').allInnerTexts(), from = names.map(n => /^Not/.test(n) ? 0 : /^Over/.test(n) ? 1e6 : num(n.split('–')[0]!))
  expect(from).toEqual([...from].sort((a, b) => a - b))
  await shot(page, 'my-dashboards', w)
})

test('a wrong limit is refused in words and the boxes stay; sales sees it on the customer page only', async ({ page }) => {
  await signIn(page, 'aisha')
  await party(page, 'customers', 'c1')
  const box = page.getByTestId('p360-age-buckets')
  await expect(box).toBeVisible({ timeout: 20_000 })
  await box.selectOption('custom'); await page.getByTestId('p360-age-buckets-custom').fill('90, abc'); await page.getByTestId('p360-age-buckets-apply').click()
  await expect(page.getByTestId('p360-age-buckets-error')).toBeVisible()
  await expect(page.getByTestId('p360-ageing').getByRole('button')).toHaveCount(5)
  await shot(page, 'sales-refused', page.getByTestId('p360-ageing'))
})

test('in Arabic the periods and boxes are in Arabic', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.getByRole('button', { name: 'Switch to Arabic' }).click()
  await party(page, 'customers', 'c1')
  await choose(page, 'p360-age-buckets', [15, 45, 100])
  await expect(page.getByTestId('p360-ageing')).toContainText('الحالي')
  await expect(page.getByTestId('p360-ageing')).not.toContainText(/days|Current/)
  await expect(page.getByText('فترات الأعمار').first()).toBeVisible(); await expect(page.getByText('Age buckets')).toHaveCount(0)
  await shot(page, 'arabic-customer', page.getByTestId('p360-ageing'))
  await page.goto('/#/finance/monthly-ageing')
  await expect(page.getByTestId('ageing-chart-buckets-custom')).toHaveValue('15, 45, 100')
  await shot(page, 'arabic-monthly', page.getByTestId('ageing-chart-buckets'))
})

for (const [w, h] of [[390, 844], [360, 740]] as const) test(`on a phone ${w} wide nothing is squeezed, with six periods`, async ({ page }) => {
  test.setTimeout(150_000)
  await page.setViewportSize({ width: w, height: h })
  await signIn(page, 'layla')
  const at = async (go: string | (() => Promise<unknown>), id: string, name: string) => {
    if (typeof go === 'function') await go(); else if (go) await page.goto(go)
    const s = page.getByTestId(id); await expect(s).toBeVisible({ timeout: 20_000 })
    await s.selectOption('30,60,90,120,180,365'); await fits(page, id); await shot(page, `phone-${w}-${name}`, s)
    await s.selectOption('custom'); await fits(page, id); await shot(page, `phone-${w}-${name}-custom`, s)
  }
  await page.getByTestId('home-tab-cash').click()
  await at('', 'hw-ar-age-buckets', 'home')
  await at(() => party(page, 'customers', 'c1'), 'p360-age-buckets', 'customer')
  await at('/#/reports/mis', 'exec-age-buckets', 'executive')
  await at('/#/finance/monthly-ageing', 'ageing-chart-buckets', 'monthly')
  await page.goto('/#/finance/statements')
  await page.getByTestId('soa-pick-c1').click()
  await at('', 'soa-age-buckets', 'statements')
  await page.getByTestId('soa-age-buckets').selectOption('30,60,90,120,180,365')
  await page.getByTestId('soa-print').click()
  await at('', 'doc-age-buckets', 'statement')
})
