import { test, expect, type Page, type Locator } from '@playwright/test'
import { addItem } from './add-item'

/* The date slider beside every From and To (26 Dec, the user's ask: like the Power BI date slicer). */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const centre = async (l: Locator) => { const b = (await l.boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 } }
/** Drags from one place by a distance; `mid` runs before the button is let go. */
const drag = async (page: Page, from: { x: number; y: number }, dx: number, mid?: () => Promise<void>) => {
  await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(from.x + dx / 2, from.y); await page.mouse.move(from.x + dx, from.y)
  if (mid) await mid()
  await page.mouse.up()
}
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5)

test.use({ actionTimeout: 10_000 })

test('dragging an end or the bar changes From and To, and the report follows once the handle is let go', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/sales/register')
  const from = page.getByTestId('reg-from'), to = page.getByTestId('reg-to'), s = page.getByTestId('date-slicer')
  await expect(s).toBeVisible()
  await from.fill('2026-01-01'); await to.fill('2026-06-30')
  let asked = 0
  page.on('request', r => { if (r.url().includes('/api/') && /from=/.test(r.url())) asked++ })
  await page.waitForLoadState('networkidle'); asked = 0
  await drag(page, await centre(s.getByTestId('date-slicer-to')), 40, async () => { await shot(page, 'slicer-dragging'); await page.waitForTimeout(300); expect(asked).toBe(0) })
  await expect(to).not.toHaveValue('2026-06-30'); await expect(from).toHaveValue('2026-01-01')
  await expect.poll(() => asked).toBeGreaterThan(0)
  const to1 = await to.inputValue(); expect(to1 > '2026-06-30').toBe(true)
  await drag(page, await centre(s.getByTestId('date-slicer-from')), 25)
  const from1 = await from.inputValue(); expect(from1 > '2026-01-01').toBe(true); await expect(to).toHaveValue(to1)
  // the bar between them moves the whole period and keeps its length
  await drag(page, await centre(s.locator('.ds-fill')), -30)
  const from2 = await from.inputValue(), to2 = await to.inputValue()
  expect(from2 < from1).toBe(true); expect(days(from2, to2)).toBe(days(from1, to1))
  // an end stops at the other
  await drag(page, await centre(s.getByTestId('date-slicer-from')), 400)
  await expect(from).toHaveValue(to2); await expect(to).toHaveValue(to2)
  // both on one day: the first move says which end is meant
  await drag(page, await centre(s.getByTestId('date-slicer-to')), -30)
  expect((await from.inputValue()) < to2).toBe(true); await expect(to).toHaveValue(to2)
})

test('typing a date moves the handle; the arrow, Page, Home and End keys move it to the day', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/reports/ledger')
  const box = page.locator('[role="search"] input[type="date"]'), s = page.getByTestId('rv-slicer'), end = s.getByTestId('rv-slicer-to')
  await box.nth(0).fill('2026-02-01'); await box.nth(1).fill('2026-05-31')
  await expect(end).toHaveAttribute('aria-valuetext', '31 May 2026')
  await end.focus(); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft')
  await expect(box.nth(1)).toHaveValue('2026-05-29')
  await page.keyboard.press('PageUp'); await expect(box.nth(1)).toHaveValue('2026-06-29')
  await page.keyboard.press('Home'); await expect(box.nth(1)).toHaveValue('2026-02-01')
  const start = s.getByTestId('rv-slicer-from'); await start.focus(); await page.keyboard.press('Home')
  await expect(box.nth(0)).toHaveValue(/-01-01$/)
})

test('both ageing reports split real invoices and bills by the periods typed: one period, four, or odd ones', async ({ page }) => {
  await signIn(page, 'layla')
  const day = (back: number) => new Date(Date.parse(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())}T00:00:00Z`) - back * 864e5).toISOString().slice(0, 10)
  const post = async (url: string, data: object) => { const r = await page.request.post(`/api${url}`, { data, headers: { 'x-requested-with': 'profix' } }); expect(r.ok(), `${url}: ${await r.text()}`).toBe(true) }
  // old unpaid invoices are entered one after another, which the 60-day freeze would stop (26 Dec)
  expect((await page.request.put('/api/settings/customer-freeze', { data: { freezeAfterDays: 0 }, headers: { 'x-requested-with': 'profix' } })).ok()).toBe(true)
  // two customers, two suppliers and two branches, from today to well over 120 days old
  for (const [i, back] of [0, 12, 25, 38, 47, 61, 75, 93, 118, 135, 160, 200].entries()) {
    await post('/sales-invoices', { date: day(back), customerId: i % 2 ? 'c1' : 'c2', wh: i % 3 ? 'WH-DXB-MAIN' : 'WH-AUH-MUS', deliver: false, riskReason: 'Ageing test', lines: [{ sku: 'LED-12', qty: 1, unitPrice: String(100 + i) }] })
    await post('/purchase-bills', { supplierId: i % 2 ? 's1' : 's2', supplierInvoiceNo: `AGE-${i}-${Date.now()}`, date: day(back), branchId: i % 3 ? 'BR-DXB' : 'BR-AUH', lines: [{ account: '6200', description: 'Freight', unitPrice: String(200 + i) }] })
  }
  const band = (late: number, b: number[]) => { let lo = 1; for (const x of b) { if (late <= x) return `${lo}–${x} days`; lo = x + 1 } return `Over ${b[b.length - 1]} days` }
  const choose = async (id: string, b: number[]) => { await page.getByTestId(id).selectOption('custom'); await page.getByTestId(`${id}-custom`).fill(b.join(', ')); await page.getByTestId(`${id}-apply`).click() }
  const num = (x: string) => Number(x.replace(/[^0-9.-]/g, '')) || 0
  const SPLITS = [[90], [30, 60, 90, 120], [15, 30, 45], [7, 14, 21, 28, 100]]
  await signIn(page, 'arjun')
  await page.goto('/#/reports/receivables-aging')
  const table = page.locator('table', { has: page.getByRole('columnheader', { name: 'Age bucket' }) })
  for (const b of SPLITS) {
    await choose('age-buckets', b)
    await expect(page.locator('.chips')).toContainText(`${b.join(' / ')} days`)
    const got = await table.evaluate(el => { const h = [...el.querySelectorAll('thead th')].map(x => (x as HTMLElement).innerText.trim().toLowerCase()), l = h.findIndex(x => x.startsWith('days overdue')), a = h.findIndex(x => x.startsWith('age bucket')); return [...el.querySelectorAll('tbody tr')].map(r => [...r.querySelectorAll('td')].map(x => (x as HTMLElement).innerText.trim())).filter(r => r[a]).map(r => [r[l]!, r[a]!]) })
    expect(got.length).toBeGreaterThanOrEqual(12)
    for (const [late, name] of got) expect(name, `${late} days late`).toBe(num(late!) ? band(num(late!), b) : 'Current')
    await shot(page, `ageing-receivables-${b.join('-')}`)
  }
  const loaded = page.waitForResponse(r => r.url().includes('/reports/payables') && r.ok())
  await page.goto('/#/finance/payables-ageing')
  const docs = ((await (await loaded).json()) as { docs: { days: number; outstanding: string }[] }).docs
  expect(docs.length).toBeGreaterThanOrEqual(12)
  for (const b of SPLITS) {
    await choose('pa-age-buckets', b)
    const want: Record<string, number> = {}
    for (const d of docs) { const k = d.days < 0 ? 'Not due' : d.days === 0 ? 'Due today' : band(d.days, b); want[k] = (want[k] ?? 0) + Number(d.outstanding) }
    await expect(page.getByTestId('pa-table')).toContainText(`Over ${b[b.length - 1]} days`)
    const got = await page.getByTestId('pa-table').locator('table').evaluate(el => { const h = [...el.querySelectorAll('thead th')].map(x => (x as HTMLElement).innerText.trim()), rows = [...el.querySelectorAll('tbody tr')].map(r => [...r.querySelectorAll('td')].map(x => (x as HTMLElement).innerText.trim())); return h.map((n, i) => [n, rows.map(r => r[i] ?? '')] as const) })
    for (const [k, v] of Object.entries(want)) { const c = got.find(x => x[0].toLowerCase() === k.toLowerCase()); expect(c, k).toBeTruthy(); expect(Math.abs(c![1].reduce((t, x) => t + num(x), 0) - v), k).toBeLessThan(0.05) }
    await shot(page, `ageing-payables-${b.join('-')}`)
  }
  for (const id of ['pa-age-buckets']) await page.getByTestId(id).selectOption('30,60,90')
})

test('an "As of" date has one handle, on both ageing reports, and the chosen periods stay', async ({ page }) => {
  await signIn(page, 'arjun')
  for (const [url, day, slider, ages] of [['/#/reports/receivables-aging', '[role="search"] input[type="date"]', 'rv-slicer', 'age-buckets'], ['/#/finance/payables-ageing', '[data-testid="pa-asof"]', 'date-slicer', 'pa-age-buckets']] as const) {
    await page.goto(url)
    await page.getByTestId(ages).selectOption('30,60,90,120')
    const box = page.locator(day).first(), was = await box.inputValue(), s = page.getByTestId(slider)
    await expect(s.getByRole('slider')).toHaveCount(1)
    await drag(page, await centre(s.getByRole('slider')), -40)
    expect((await box.inputValue()) < was).toBe(true)
    await expect(page.getByTestId(ages)).toHaveValue('30,60,90,120')
    await shot(page, `slicer-${slider === 'rv-slicer' ? 'receivables' : 'payables'}-ageing`)
    await page.getByTestId(ages).selectOption('30,60,90')
  }
})

test('in Arabic it runs from the right', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/reports/ledger')
  await page.getByRole('button', { name: 'Switch to Arabic' }).click()
  const box = page.locator('[role="search"] input[type="date"]'), s = page.getByTestId('rv-slicer')
  await box.nth(0).fill('2026-02-01'); await box.nth(1).fill('2026-05-31')
  const a = await centre(s.getByTestId('rv-slicer-from')), b = await centre(s.getByTestId('rv-slicer-to'))
  expect(a.x).toBeGreaterThan(b.x)
  await drag(page, b, -30)
  expect((await box.nth(1).inputValue()) > '2026-05-31').toBe(true)
  await expect(s.getByTestId('rv-slicer-from')).toHaveAttribute('aria-label', 'اسحب تاريخ البداية')
  await shot(page, 'slicer-arabic')
})

test('a list: Custom dates span the list, and an end not moved stays open', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices')
  await page.getByTestId('grid-date').first().selectOption('Custom')
  const s = page.getByTestId('grid-slicer')
  await expect(s).toBeVisible()
  await drag(page, await centre(s.getByTestId('grid-slicer-from')), 60)
  await expect(page.getByTestId('grid-from')).not.toHaveValue(''); await expect(page.getByTestId('grid-to')).toHaveValue('')
  await shot(page, 'slicer-invoice-list')
})

/** What is crowded about a slider on a phone: something beside it, From and To on different lines, handles on each other, or a box cut short. */
const crowded = (s: Locator) => s.evaluate(el => {
  const out: string[] = [], box = (x: Element) => x.getBoundingClientRect(), me = box(el), kids = [...el.parentElement!.children].filter(x => x !== el && box(x).width > 0)
  for (const k of kids) { const b = box(k); if (/^ds-(prev|next)$/.test((k as HTMLElement).dataset.testid ?? '') && (b.right <= me.left || b.left >= me.right)) continue /* the day arrows of Daily Sales stand at the slider's two ends */
    if (b.top < me.bottom - 1 && b.bottom > me.top + 1) out.push(`${(k as HTMLElement).innerText.slice(0, 20) || k.tagName} is on the slider's line`) }
  const [a, b] = [...el.querySelectorAll('.ds-handle')].map(box)
  if (a && b && a.left < b.right - 0.5 && b.left < a.right - 0.5) out.push('the handles cover each other')
  for (const h of [a, b]) if (h && (h.left < me.left - 1 || h.right > me.right + 1)) out.push('a handle runs out of the slider')
  const dates = [...el.parentElement!.querySelectorAll('input[type=date]')].map(box)
  if (b && dates.length === 2 && Math.abs(dates[0]!.top - dates[1]!.top) > 2) out.push('From and To are on different lines')
  for (const d of dates) if (d.width < 118) out.push(`a date box is only ${Math.round(d.width)} wide`)
  return out
})

/** A screen, who opens it, and what to do first where the dates show only once asked for. */
const SCREENS: [string, string, ((page: Page) => Promise<unknown>)?][] = [
  ['reports/ledger', 'layla'], ['reports/stock-valuation', 'layla'], ['reports/receivables-aging', 'layla'], ['reports/sales-margin', 'layla'], ['reports/mis', 'layla'], ['reports/profitability', 'layla'],
  ['reports/sales-reports', 'layla'], ['reports/category-brand', 'layla'], ['reports/builder', 'layla', async p => { await p.getByTestId('rs-go').click(); await p.getByTestId('rb-step-2').locator('.rb-step-head').click() }], ['reports/sales-performance', 'layla', async p => { await p.getByTestId('sp-tab-areas').click(); await p.getByTestId('sp-period').selectOption('custom') }], ['sales/register', 'layla'], ['procurement/register', 'layla'], ['sales/salesman-reports', 'layla'],
  ['finance/statements', 'arjun'], ['finance/monthly-ageing', 'arjun'], ['finance/payables-ageing', 'arjun'], ['finance/payables-due', 'arjun'], ['finance/financial-statements', 'arjun'],
  ['finance/ledger', 'arjun'], ['finance/cash-flow', 'arjun'], ['finance/cost-centres', 'arjun'], ['finance/corporate-tax', 'arjun'], ['sales/daily-sales', 'arjun'], ['sales/cash-collection', 'arjun'], ['finance/currencies', 'arjun'], ['finance/cost-centre-master', 'arjun'],
  ['settings/audit', 'layla'], ['hr/gratuity', 'mariam'], ['projects/timesheets', 'layla'],
]
for (const [w, h] of [[1440, 900], [390, 844], [360, 740]] as const) test(`every screen with a date range has it, inside the page at ${w} wide`, async ({ page }) => {
  test.setTimeout(240_000)
  await page.setViewportSize({ width: w, height: h })
  let who = ''
  const bad: string[] = []
  for (const [url, user, first] of SCREENS) {
    if (user !== who) { await signIn(page, user); who = user }
    await page.goto(`/#/${url}`)
    await expect(page.locator('main h1').first()).toBeVisible()
    if (first) await first(page)
    const s = page.locator('main .date-slicer').first(), more = page.getByTestId('report-filters')
    if (w < 500 && await more.waitFor({ timeout: 700 }).then(() => true, () => false) && await more.getAttribute('aria-expanded') === 'false') await more.click()
    if (!await s.waitFor({ timeout: 4_000 }).then(() => true, () => false)) { bad.push(`${url}: no slider (${page.url().split('#')[1]})`); await shot(page, `missing-${w}-${url.replace('/', '-')}`); continue }
    if (w < 500) { bad.push(...(await crowded(s)).map(x => `${url}: ${x}`)); await s.evaluate(el => el.scrollIntoView({ block: 'center' })) }
    const b = (await s.boundingBox())!, wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    if (b.x < 0 || b.x + b.width > w + 1) bad.push(`${url}: runs off the page (${Math.round(b.x)} to ${Math.round(b.x + b.width)})`)
    if (wide > 1) bad.push(`${url}: the page scrolls sideways by ${wide}`)
    await shot(page, `screen-${w}-${url.replace('/', '-')}`)
  }
  expect(bad).toEqual([])
})

test('the CRM dashboard, the statement popup and the price history popup have it too', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/crm/home')
  await page.getByTestId('crm-dash').getByRole('combobox', { name: 'Period' }).selectOption('Custom')
  const crm = page.getByTestId('crm-dash').getByTestId('date-slicer'), start = await page.getByTestId('cd-from').inputValue()
  await drag(page, await centre(crm.getByTestId('date-slicer-from')), -50)
  expect((await page.getByTestId('cd-from').inputValue()) < start).toBe(true)
  await shot(page, 'slicer-crm-dashboard')
  await page.goto('/#/sales/orders')
  await page.getByRole('button', { name: 'New sales order' }).click()
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await addItem(page, 'LED-12')
  await page.getByTestId('price-hist-LED-12').click()
  const hist = page.getByTestId('price-hist')
  await expect(hist.getByTestId('ph-from')).toHaveValue('')
  await drag(page, await centre(hist.getByTestId('date-slicer-from')), 60)
  await expect(hist.getByTestId('ph-from')).not.toHaveValue(''); await expect(hist.getByTestId('ph-to')).toHaveValue('')
  await shot(page, 'slicer-price-history')
  await signIn(page, 'arjun')
  await page.goto('/#/masters/customers')
  await page.getByRole('row', { name: /Desert Rose Interiors/ }).first().click()
  await page.getByTestId('party-statement').click()
  // it starts on 1 January, which on that day is also its last day: an earlier start leaves room to drag whatever the date is
  const pop = page.getByTestId('party-statement-popup'); await pop.getByTestId('st-from').fill(`${Number((await pop.getByTestId('st-from').inputValue()).slice(0, 4)) - 1}-06-01`)
  const first = await pop.getByTestId('st-from').inputValue()
  await expect(pop.getByTestId('date-slicer')).toBeVisible()
  await drag(page, await centre(pop.getByTestId('date-slicer-from')), 30)
  expect((await pop.getByTestId('st-from').inputValue()) > first).toBe(true)
  await shot(page, 'slicer-statement-popup')
  await pop.getByTestId('st-type-outstanding').click()
  await expect(pop.getByRole('slider')).toHaveCount(1)
})

test('a storekeeper in another branch has it on the stock reports they may open', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/reports/ledger')
  const box = page.locator('[role="search"] input[type="date"]').first(), was = await box.inputValue()
  await drag(page, await centre(page.getByTestId('rv-slicer-from')), -60)
  expect((await box.inputValue()) < was).toBe(true)
  await expect(page.locator('main')).toContainText(/\d+ rows/)
  await shot(page, 'slicer-storekeeper')
})

test('on a phone: two days next to each other are still two handles, and the lists, popups and CRM dashboard are not crowded', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'arjun')
  await page.goto('/#/sales/register')
  const from = page.getByTestId('reg-from'), to = page.getByTestId('reg-to'), s = page.getByTestId('date-slicer')
  await from.fill('2026-06-10'); await to.fill('2026-06-10')
  await s.evaluate(el => el.scrollIntoView({ block: 'center' }))
  expect(await crowded(s)).toEqual([])
  await drag(page, await centre(s.getByTestId('date-slicer-to')), 40)
  await expect(from).toHaveValue('2026-06-10'); expect((await to.inputValue()) > '2026-06-10').toBe(true)
  await drag(page, await centre(s.getByTestId('date-slicer-from')), -40)
  expect((await from.inputValue()) < '2026-06-10').toBe(true)
  const was = [await from.inputValue(), await to.inputValue()]
  await drag(page, await centre(s.locator('.ds-fill')), 30)
  expect(days(await from.inputValue(), await to.inputValue())).toBe(days(was[0]!, was[1]!))
  await shot(page, 'phone-sales-register')
  await page.goto('/#/masters/customers')
  await page.locator('main').getByText('Desert Rose Interiors').filter({ visible: true }).first().click()
  // on a phone the less used actions are under More
  if (!await page.getByTestId('party-statement').isVisible()) await page.getByTestId('foot-more').or(page.getByTestId('drawer-foot-more')).filter({ visible: true }).first().click()
  await page.getByTestId('party-statement').click()
  const pop = page.getByTestId('party-statement-popup')
  await expect(pop.getByTestId('date-slicer')).toBeVisible()
  await shot(page, 'phone-statement-popup')
  expect(await crowded(pop.getByTestId('date-slicer'))).toEqual([])
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices')
  await page.locator('main').getByRole('button', { name: 'Filters', exact: true }).click()
  await page.getByTestId('grid-date').first().selectOption('Custom')
  await page.getByTestId('grid-slicer').evaluate(el => el.scrollIntoView({ block: 'center' }))
  await shot(page, 'phone-invoice-list')
  expect(await crowded(page.getByTestId('grid-slicer'))).toEqual([])
  await page.goto('/#/crm/home')
  await page.getByTestId('crm-dash').getByRole('combobox', { name: 'Period' }).selectOption('Custom')
  const crm = page.getByTestId('crm-dash').getByTestId('date-slicer')
  await crm.evaluate(el => el.scrollIntoView({ block: 'center' }))
  await shot(page, 'phone-crm-dashboard')
  expect(await crowded(crm)).toEqual([])
})
