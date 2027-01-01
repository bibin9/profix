import { test, expect, devices, type Browser, type Page } from '@playwright/test'
import { seedGridDocs } from './grid-seed'

/* Slide arrows (24 Dec, from the user's Zoho photos): every side list and filter bar has an arrow
   that slides it away so the report takes the whole width, and a tab that brings it back with what was set in it.
   Also the kinds of report on the Report Builder's first page, and all of it in the dark and Classic themes. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const BASE = 'http://localhost:4100'
const ROLES = ['layla', 'yousuf', 'aisha', 'arjun', 'mariam'] as const
const strip = (d: (typeof devices)[string]) => { const { defaultBrowserType: _, ...rest } = d; return rest }
const DEVICES = { desktop: { viewport: { width: 1440, height: 900 } }, tablet: { viewport: { width: 900, height: 1100 } }, android: strip(devices['Pixel 7']) } as const
type Dev = keyof typeof DEVICES
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const tap = async (page: Page, id: string) => { const b = page.getByTestId(id); await b.evaluate(e => e.scrollIntoView({ block: 'center' })); await b.click() }
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)

async function signIn(browser: Browser, dev: Dev, who: string, prefs: Record<string, string>) {
  const ctx = await browser.newContext({ ...DEVICES[dev], baseURL: BASE, timezoneId: 'Asia/Dubai', reducedMotion: 'reduce', storageState: { cookies: [], origins: [{ origin: BASE, localStorage: [{ name: 'profix.e2e.reportsOpen', value: '1' }] }] } })
  const page = await ctx.newPage()
  page.setDefaultTimeout(15_000)
  const errors: string[] = []
  page.on('pageerror', e => errors.push(String(e)))
  await page.goto('/')
  await page.evaluate(p => localStorage.setItem('qanat.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('qanat.prefs') || '{}'), ...p })), prefs)
  await page.reload()
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await tap(page, 'login-submit')
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  return { ctx, page, errors }
}
/** The arrow never sits over a field or another button. */
const clear = (page: Page, part: string) => page.getByTestId(`${part}-slide`).evaluate(a => {
  const r = a.getBoundingClientRect()
  return [...a.parentElement!.querySelectorAll('input:not([type=radio]), select, button')].filter(e => e !== a).filter(e => { const b = e.getBoundingClientRect(); return b.width && Math.min(b.right, r.right) - Math.max(b.left, r.left) > 2 && Math.min(b.bottom, r.bottom) - Math.max(b.top, r.top) > 2 }).map(e => (e as HTMLElement).dataset.testid ?? e.outerHTML.slice(0, 80))
})
/** Slide one part away and back; `inside` is something in it. */
async function awayAndBack(page: Page, part: string, inside: string, tag: string) {
  await expect(page.getByTestId(inside).first()).toBeVisible()
  if (part !== 'hub-areas') expect(await clear(page, part), `${part}: the arrow covers a field`).toEqual([])
  await tap(page, `${part}-slide`)
  await expect(page.getByTestId(inside).first()).toBeHidden()
  await expect(page.getByTestId(`${part}-slide`)).toBeHidden()
  await expect(page.getByTestId(`${part}-open`)).toBeVisible()
  await fits(page)
  await shot(page, `slide-${tag}-${part}-away`)
  await tap(page, `${part}-open`)
  await expect(page.getByTestId(inside).first()).toBeVisible()
  await expect(page.getByTestId(`${part}-open`)).toHaveCount(0)
}

/** The Filters button of a report (31 Dec): it closes and opens everything but the dates. */
async function filtersAndBack(page: Page, bar: string, inside: string, tag: string) {
  const btn = page.getByTestId(`${bar}-filters`)
  await expect(page.getByTestId(inside).first()).toBeVisible()
  await tap(page, `${bar}-filters`)
  await expect(btn).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByTestId(inside).first()).toBeHidden()
  await fits(page)
  await shot(page, `slide-${tag}-${bar}-away`)
  await tap(page, `${bar}-filters`)
  await expect(page.getByTestId(inside).first()).toBeVisible()
}

test.beforeAll(async ({ browser }) => { await seedGridDocs(browser) })

for (const dev of Object.keys(DEVICES) as Dev[]) for (const who of ROLES) for (const lang of ['en', 'ar'] as const) {
  test(`slide arrows · ${dev} · ${who} · ${lang}`, async ({ browser }) => {
    test.setTimeout(120_000)
    const { ctx, page, errors } = await signIn(browser, dev, who, { lang })
    const tag = `${who}-${lang}-${dev}`
    const opened: string[] = []
    // the Report library: the areas on one side and the shortcuts on the other; the choice is remembered on this device
    await page.goto('/#/reports/library')
    if (await page.getByTestId('report-hub').waitFor({ timeout: 8_000 }).then(() => true, () => false)) {
      opened.push('library')
      await shot(page, `slide-${tag}-library`)
      if (dev === 'android') await expect(page.getByTestId('hub-areas-slide')).toBeHidden()
      else {
        await awayAndBack(page, 'hub-areas', 'hub-cat-favs', tag)
        await awayAndBack(page, 'hub-shortcuts', 'hub-shortcuts-slide', tag)
        await tap(page, 'hub-areas-slide')
        await page.reload()
        await expect(page.getByTestId('hub-areas-open')).toBeVisible({ timeout: 15_000 })
        await tap(page, 'hub-areas-open')
      }
      await fits(page)
    }
    // Sales reports and Category reports: the list of reports, and the filters with what was typed in them
    for (const [route, list, bar, date, inside] of [['sales-reports', 'sr-list', 'sr-bar', 'sr-from', 'sr-code'], ['category-brand', 'cr-list', 'cr-bar', 'cr-from', 'cr-category']] as const) {
      await page.goto(`/#/reports/${route}`)
      if (!(await page.getByTestId(bar).waitFor({ timeout: 8_000 }).then(() => true, () => false))) { await shot(page, `slide-${tag}-${route}-not-open`); continue }
      opened.push(route)
      // on a phone the filters open from the bar at the bottom, over the list (1 Jan): shut while the list is used
      if (dev === 'android') await tap(page, `${bar}-filters`)
      await awayAndBack(page, list, `${list}-slide`, tag)
      if (dev === 'android') await tap(page, `${bar}-filters`)
      await page.getByTestId(date).fill('2026-02-01')
      await filtersAndBack(page, bar, inside, tag)
      await expect(page.getByTestId(date)).toHaveValue('2026-02-01')
    }
    // the MIS report pages share one filter bar
    await page.goto('/#/reports/mis')
    if (await page.getByTestId('mis-preset').waitFor({ timeout: 8_000 }).then(() => true, () => false)) {
      opened.push('mis')
      await filtersAndBack(page, 'mis-bar', 'mis-preset', tag)
    } else await shot(page, `slide-${tag}-mis-not-open`)
    test.info().annotations.push({ type: 'opened', description: `${who}: ${opened.join(', ') || 'none'}` })
    if (who === 'layla') expect(opened).toEqual(['library', 'sales-reports', 'category-brand', 'mis'])
    expect(errors).toEqual([])
    await ctx.close()
  })
}

for (const [name, prefs] of [['light', {}], ['dark', { dark: true }], ['classic', { look: 'classic', dark: false }]] as const) {
  test(`the first page: every kind of report runs · ${name}`, async ({ browser }) => {
    test.setTimeout(120_000)
    const { ctx, page, errors } = await signIn(browser, 'desktop', 'layla', {})
    // a first sign-in on a device starts in the company's look, so the theme is chosen after it
    await page.evaluate(p => localStorage.setItem('qanat.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('qanat.prefs') || '{}'), ...p })), prefs)
    await page.reload()
    await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
    // the theme really is on, or the pictures prove nothing
    const root = page.locator('html')
    if (name === 'dark') await expect(root).toHaveClass(/(^| )dark( |$)/); else await expect(root).not.toHaveClass(/(^| )dark( |$)/)
    if (name === 'classic') await expect(root).toHaveAttribute('data-theme', 'classic')
    await page.goto('/#/reports/library')
    await tap(page, 'lib-builder')
    for (const kind of ['list', 'summary', 'matrix', 'month'] as const) {
      await expect(page.getByTestId('rb-start')).toBeVisible()
      await expect(page.getByTestId('rs-name')).toHaveValue('')
      await page.getByTestId('rs-name').fill(`Invoices as ${kind}`)
      await tap(page, `rs-source-sales-invoices`)
      await tap(page, `rs-kind-${kind}`)
      await shot(page, `kind-${name}-${kind}-first`)
      await tap(page, 'rs-go')
      await expect(page.getByTestId('rb-steps')).toBeVisible()
      await shot(page, `kind-${name}-${kind}-steps`)
      await tap(page, 'rb-run')
      await expect(page.getByTestId('rb-table')).toBeVisible()
      expect(await page.getByTestId('rb-table').locator('tbody tr').count()).toBeGreaterThan(0)
      if (kind === 'matrix') await expect(page.getByTestId('rb-matrix-chip')).toBeVisible()
      if (kind === 'summary') await expect(page.getByTestId('rb-chartcard')).toBeVisible()
      await shot(page, `kind-${name}-${kind}-report`)
      await tap(page, 'rb-new')
    }
    // a list with no dates has no months, and says so
    await tap(page, 'rs-kind-month')
    await tap(page, 'rs-source-customers')
    await expect(page.getByTestId('rs-kind-month')).toBeDisabled()
    await expect(page.getByTestId('rs-kind-list')).toBeChecked()
    // Cancel on a new report goes back to the last report, still as it was
    await tap(page, 'rs-cancel')
    await expect(page.getByTestId('rb-steps')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Invoices as month' })).toBeVisible()
    expect(errors).toEqual([])
    await ctx.close()
  })
}

test('dates in Step 2 narrow the report, and a saved report opens on its steps, not the first page', async ({ browser }) => {
  const { ctx, page } = await signIn(browser, 'desktop', 'layla', {})
  await page.goto('/#/reports/builder')
  await page.getByTestId('rs-name').fill('Dated invoices')
  await tap(page, 'rs-go')
  await tap(page, 'rb-step-2-toggle')
  await page.getByTestId('rb-s-from').fill('2020-01-01')
  await page.getByTestId('rb-s-to').fill('2020-01-31')
  await expect(page.getByTestId('rb-count')).toContainText('0 ')
  await page.getByTestId('rb-s-to').fill('')
  await expect(page.getByTestId('rb-count')).not.toContainText(/^0 /)
  await tap(page, 'rb-save')
  await expect(page.getByTestId('rb-name')).toHaveValue('Dated invoices')
  await tap(page, 'rb-save-confirm')
  await expect(page.getByTestId('rb-name')).toHaveCount(0, { timeout: 15_000 })
  await page.goto('/#/reports/library')
  await tap(page, 'hub-cat-saved')
  await tap(page, 'lib-saved-Dated invoices')
  await expect(page.getByTestId('rb-steps')).toBeVisible()
  await expect(page.getByTestId('rb-start')).toHaveCount(0)
  await tap(page, 'rb-step-2-toggle')
  await expect(page.getByTestId('rb-s-from')).toHaveValue('2020-01-01')
  await page.goto('/#/reports/library')
  await tap(page, 'hub-cat-saved')
  await tap(page, 'lib-delete-Dated invoices')
  await tap(page, 'lib-confirm-yes')
  await expect(page.getByTestId('lib-saved-Dated invoices')).toHaveCount(0, { timeout: 15_000 })
  await ctx.close()
})

/* 24 Dec, the user: "Slide arrows wherever its applicable not only for reports" */
const PARTS: [route: string, name: string, parts: string[]][] = [
  ['sales/invoices', 'invoices', ['list-filters']], ['procurement/orders', 'purchase-orders', ['list-filters']], ['inventory/items', 'items', ['list-filters']],
  ['finance/statements', 'statements', ['soa-list']], ['crm/leads', 'leads', ['leads-bar']],
  ['settings/process', 'studio', ['ps-docs-side']], ['reports/help', 'help', ['help-toc']], ['reports/profitability', 'profitability', ['mis-views']],
]
for (const dev of ['desktop', 'android'] as const) for (const who of ROLES) {
  const lang = dev === 'desktop' ? 'en' : 'ar'
  test(`slide arrows on every other screen · ${dev} · ${who} · ${lang}`, async ({ browser }) => {
    test.setTimeout(150_000)
    const { ctx, page, errors } = await signIn(browser, dev, who, { lang })
    const seen: string[] = []
    for (const [route, name, parts] of PARTS) {
      await page.goto(`/#/${route}`)
      await expect(page.getByTestId('user-menu').or(page.locator('.mobile-layout')).first()).toBeVisible()
      for (const part of parts) {
        const arrow = page.getByTestId(`${part}-slide`)
        // a screen this role may not open has no arrow; a phone keeps its own Filters button on lists and its picker on Profitability
        if (!(await arrow.waitFor({ timeout: 5_000 }).then(() => true, () => false))) continue
        // the server may still refuse the page to this role: it then says so in place of the filters
        await page.waitForTimeout(500)
        if (!(await arrow.isVisible())) continue
        seen.push(part === 'list-filters' ? name : part)
        await tap(page, `${part}-slide`)
        await expect(arrow).toBeHidden()
        await expect(page.getByTestId(`${part}-open`)).toBeVisible()
        await fits(page)
        await shot(page, `more-${who}-${lang}-${dev}-${name}-${part}-away`)
        await tap(page, `${part}-open`)
        await expect(arrow).toBeVisible()
        await expect(page.getByTestId(`${part}-open`)).toHaveCount(0)
      }
    }
    test.info().annotations.push({ type: 'opened', description: `${who}: ${seen.join(', ')}` })
    if (who === 'layla' && dev === 'desktop') expect(seen).toEqual(['invoices', 'purchase-orders', 'items', 'soa-list', 'leads-bar', 'ps-docs-side', 'help-toc', 'mis-views'])
    expect(errors).toEqual([])
    await ctx.close()
  })
}

test('a list keeps its filters while they are away, and says how many still narrow it', async ({ browser }) => {
  const { ctx, page } = await signIn(browser, 'desktop', 'layla', {})
  await page.goto('/#/sales/invoices')
  const all = Number(await page.getByTestId('list-count').getAttribute('data-count'))
  await page.locator('.list-search input').first().fill('Qasba')
  await expect.poll(async () => Number(await page.getByTestId('list-count').getAttribute('data-count'))).toBeLessThan(all)
  const n = await page.getByTestId('list-count').getAttribute('data-count')
  await tap(page, 'list-filters-slide')
  await expect(page.locator('.list-search input').first()).toBeHidden()
  await expect(page.getByTestId('list-filters-open')).toContainText('Filters (1)')
  await expect(page.getByTestId('list-count')).toHaveAttribute('data-count', n!)
  // the list's own tools stay
  for (const id of ['list-count', 'list-tools', 'list-clear-filters']) await expect(page.getByTestId(id)).toBeVisible()
  await shot(page, 'more-list-filters-away-1-active')
  await tap(page, 'list-filters-open')
  await expect(page.locator('.list-search input').first()).toHaveValue('Qasba')
  await tap(page, 'list-filters-slide')
  await tap(page, 'list-clear-filters')
  await expect(page.getByTestId('list-count')).toHaveAttribute('data-count', String(all))
  await expect(page.getByTestId('list-filters-open')).not.toContainText('(')
  await ctx.close()
})

for (const dev of ['desktop', 'android'] as const) test(`documents, the item finder, an estimate and the Studio chart · ${dev}`, async ({ browser }) => {
  test.setTimeout(120_000)
  const { ctx, page, errors } = await signIn(browser, dev, 'layla', {})
  const r = ctx.request, H = { 'x-requested-with': 'profix' }
  const so = await r.post('/api/sales-orders', { headers: H, data: { customerId: 'c1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '2' }] } })
  expect(so.ok(), await so.text()).toBe(true)
  const est = await r.post('/api/estimates', { headers: H, data: { customerId: 'c1', title: `Arrow check ${dev}`, trade: 'mep', site: '' } })
  expect(est.ok(), await est.text()).toBe(true)
  // side cards beside an invoice (a column) and a purchase or sales order (a row after the lines); the choice is remembered
  for (const [i, route] of ['sales/invoices', 'procurement/orders', 'sales/orders'].entries()) {
    await page.goto(`/#/${route}`)
    await page.reload()
    const rows = page.locator('.table-card tbody tr, .table-card [data-testid^="card-"], .table-card .m-card')
    await rows.first().click()
    await expect(page.locator('.doc-aside')).toBeVisible({ timeout: 15_000 })
    const main = page.locator('.doc-main > *').first(), w0 = (await main.boundingBox())!.width
    // the arrow sits on the side cards themselves, not somewhere else on the document
    const at = (await page.getByTestId('doc-side-slide').boundingBox())!, cards = (await page.locator('.doc-aside').boundingBox())!
    expect(at.y + at.height / 2).toBeGreaterThan(cards.y); expect(at.y + at.height / 2).toBeLessThan(cards.y + cards.height)
    await tap(page, 'doc-side-slide')
    await expect(page.locator('.doc-aside')).toHaveCount(0)
    if (dev === 'desktop' && i === 0) await expect.poll(async () => (await main.boundingBox())!.width).toBeGreaterThan(w0 + 150)
    await shot(page, `more-doc-${dev}-${route.replace('/', '-')}-away`)
    await tap(page, 'doc-side-open')
    await expect(page.locator('.doc-aside')).toBeVisible()
    await shot(page, `more-doc-${dev}-${route.replace('/', '-')}-back`)
    await tap(page, 'drawer-close')
  }
  // the item finder: the filters on one side, the item's details on the other; what was searched and ticked stays
  await page.goto('/#/sales/invoices')
  await tap(page, 'inv-new')
  await tap(page, 'line-find-items')
  // the finder opens over the top menu: its close button is in full view (24 Dec: the menu covered it and the title)
  await expect(page.getByTestId('ip-close')).toBeVisible()
  expect(await page.evaluate(() => { const z = (q: string) => { const e = document.querySelector(q); return e ? Number(getComputedStyle(e).zIndex) || 0 : 0 }; return z('.topnav') < z('.ip-wrap') })).toBe(true)
  await page.getByTestId('ip-search').fill('cable')
  await expect(page.getByTestId('ip-filters')).toBeVisible()
  for (const part of dev === 'desktop' ? ['ip-side', 'ip-info'] : ['ip-side']) {
    const list = page.locator('.ip-main'), w0 = (await list.boundingBox())!.width
    await page.getByTestId(`${part}-slide`).click()
    if (dev === 'desktop') await expect.poll(async () => (await list.boundingBox())!.width).toBeGreaterThan(w0 + 150)
    await expect(page.getByTestId('ip-search')).toHaveValue('cable')
    await shot(page, `more-finder-${dev}-${part}-away`)
    await page.getByTestId(`${part}-open`).click()
  }
  await page.getByTestId('ip-close').click()
  // an estimate's build-up
  await page.goto('/#/projects/estimates')
  await page.reload()
  await page.getByText(`Arrow check ${dev}`).first().click()
  await awayAndBack(page, 'est-side', 'est-summary', `layla-en-${dev}`)
  // the Studio chart: a step picked on the chart brings its settings back
  if (dev === 'desktop') {
    await page.goto('/#/settings/process')
    await tap(page, 'ps-view-canvas'); await tap(page, 'ps-doc-sales_order')
    await expect(page.getByTestId('cv-side')).toBeVisible({ timeout: 15_000 })
    await tap(page, 'cv-panel-slide')
    await expect(page.getByTestId('cv-side')).toHaveCount(0)
    await shot(page, 'more-studio-chart-away')
    await page.locator('.react-flow__node').first().click()
    await expect(page.getByTestId('cv-side')).toBeVisible()
  }
  expect(errors).toEqual([])
  await ctx.close()
})
