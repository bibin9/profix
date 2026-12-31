import { test, expect, devices, type Browser, type Page } from '@playwright/test'

/* Per-person settings, round 2 (20 Dec, from the ServiceDesk screens the user shared). Display choices (dark mode, text
   size, menu style), the columns and their order on each list, saved report views and dashboards follow each person's
   login: set on a desktop, they are there on an Android phone (Pixel 7) and an iPhone-sized screen (iPhone 15). Two
   people sharing one browser no longer share them. Columns can be moved up and down; the first column stays first.
   Every role, in English and Arabic. The iPhone size runs on Chromium here, since this machine cannot fetch WebKit. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const BASE = 'http://localhost:4100'
const ROLES = ['layla', 'yousuf', 'aisha', 'arjun', 'mariam'] as const
const LISTS = ['#/sales/quotations', '#/procurement/orders', '#/inventory/transfers', '#/finance/bills', '#/sales/invoices'] as const
const strip = (d: (typeof devices)[string]) => { const { defaultBrowserType: _, ...rest } = d; return rest }
const DEVICES = { desktop: { viewport: { width: 1440, height: 900 } }, android: strip(devices['Pixel 7']), iphone: strip(devices['iPhone 15']) } as const
type Dev = keyof typeof DEVICES

async function open(browser: Browser, dev: Dev) {
  const ctx = await browser.newContext({ ...DEVICES[dev], baseURL: BASE, timezoneId: 'Asia/Dubai', reducedMotion: 'reduce',
    storageState: { cookies: [], origins: [{ origin: BASE, localStorage: [{ name: 'profix.e2e.openAfterSave', value: '1' }, { name: 'profix.e2e.reportsOpen', value: '1' }, { name: 'profix.e2e.submitDrafts', value: '1' }] }] } })
  return { ctx, page: await ctx.newPage() }
}
async function signIn(page: Page, who: string, lang: 'en' | 'ar') {
  await page.goto('/')
  await page.evaluate(l => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = l; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }, lang)
  await page.reload()
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
async function signOut(page: Page) {
  await page.getByTestId('user-menu').click()
  await page.getByTestId('sign-out-top').click()
  await expect(page.getByTestId('login-email')).toBeVisible({ timeout: 15_000 })
}
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const fs = (page: Page) => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--fs').trim())
const mine = async (page: Page) => (await page.request.get('/api/me/settings')).json() as Promise<Record<string, any>>
async function firstList(page: Page) {
  for (const h of LISTS) {
    await page.goto('/' + h)
    if (await page.getByTestId('list-count').waitFor({ timeout: 8_000 }).then(() => true, () => false)) {
      if (await page.getByTestId('list-columns').count()) return h
    }
  }
  return null
}
const headers = (page: Page) => page.locator('.table-card table.dt thead th').evaluateAll(ths => ths.map(th => th.getAttribute('data-label') ?? '').filter(Boolean))

for (const who of ROLES) for (const lang of ['en', 'ar'] as const) {
  test(`per-person settings · ${who} · ${lang}`, async ({ browser }) => {
    test.setTimeout(300_000)
    const other = who === 'aisha' ? 'layla' : 'aisha'
    // 1. on a desktop: dark mode, larger text, and a column moved up
    const A = await open(browser, 'desktop')
    // start clean: anything this person kept from an earlier run is put away first
    {
      const c = await open(browser, 'desktop')
      await c.ctx.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })
      for (const k of Object.keys(await (await c.ctx.request.get('/api/me/settings')).json())) await c.ctx.request.put(`/api/me/settings/${k}`, { data: { json: 'null' } })
      await c.ctx.close()
    }
    await signIn(A.page, who, lang)
    await A.page.getByTestId('user-menu').click()
    await A.page.getByTestId('text-size-larger').click()
    await A.page.getByTestId('font-inter').click()
    await A.page.getByTestId('dark-toggle').click()
    await expect(A.page.locator('html')).toHaveClass(/dark/)
    await expect(A.page.locator('html')).toHaveAttribute('data-font', 'inter')
    await expect.poll(() => fs(A.page)).toBe('18px')
    const list = await firstList(A.page)
    let order: string[] = []
    if (list) {
      const before = await headers(A.page)
      await A.page.getByTestId('list-columns').locator('summary').click()
      const last = before[before.length - 1]!
      const ups = A.page.locator('[data-testid^="col-up-"]:not([disabled])')
      const upCount = await ups.count()
      expect(upCount, 'columns can be moved').toBeGreaterThan(0)
      await ups.last().click()
      order = await headers(A.page)
      expect(order, 'the order changed').not.toEqual(before)
      expect(order[0], 'the first column stays first').toBe(before[0])
      expect(order.indexOf(last)).toBeLessThan(before.indexOf(last))
      await shot(A.page, `r2-desktop-${who}-${lang}-columns-moved`)
      await A.page.getByTestId('list-columns').locator('summary').click()
    }
    // a saved report view (English labels; the view's name is the person's own text)
    if (lang === 'en') {
      await A.page.goto('/#/reports/stock-valuation')
      const save = A.page.getByRole('button', { name: 'Save view' })
      if (await save.waitFor({ timeout: 8_000 }).then(() => true, () => false)) {
        await save.click()
        await A.page.getByPlaceholder('e.g. Sharjah Operations').fill(`Mine ${who}`)
        await A.page.getByPlaceholder('e.g. Sharjah Operations').press('Enter')
        await expect.poll(async () => ((await mine(A.page)).views ?? []).map((v: { name: string }) => v.name)).toContain(`Mine ${who}`)
      }
    }
    await expect.poll(async () => (await mine(A.page)).display?.textSize, { timeout: 10_000 }).toBe('larger')
    expect((await mine(A.page)).display.dark).toBe(true)
    // 2. the same person on an Android phone and an iPhone-sized screen: it is all there
    for (const dev of ['android', 'iphone'] as const) {
      const B = await open(browser, dev)
      await signIn(B.page, who, lang)
      await expect(B.page.locator('html')).toHaveClass(/dark/)
      await expect.poll(() => fs(B.page)).toBe('18px')
      await expect(B.page.locator('html')).toHaveAttribute('data-font', 'inter')
      if (list) {
        await B.page.goto('/' + list)
        await B.page.getByTestId('list-count').waitFor()
        const t = B.page.getByTestId('list-filters-toggle')
        if (await t.isVisible()) await t.click()
        await B.page.getByTestId('list-columns').locator('summary').click()
        const rows = await B.page.locator('.col-chooser-pop .col-row input:checked').evaluateAll(xs => xs.map(x => (x.closest('.col-row') as HTMLElement).dataset.testid!.replace('col-row-', '')))
        const s = await mine(B.page)
        const key = Object.keys(s).find(k => k.startsWith('listcols.'))!
        expect(rows, 'the phone lists the columns in the order chosen on the desktop').toEqual(s[key])
        await shot(B.page, `r2-${dev}-${who}-${lang}-same-columns`)
      }
      if (lang === 'en') expect(((await mine(B.page)).views ?? []).map((v: { name: string }) => v.name)).toContain(`Mine ${who}`)
      await B.ctx.close()
    }
    // 3. someone else signs in on the same desktop browser: not this person's look
    await signOut(A.page)
    await signIn(A.page, other, lang)
    await expect(A.page.locator('html')).not.toHaveClass(/(^|\s)dark(\s|$)/)
    await expect.poll(() => fs(A.page)).toBe('15px')
    await expect(A.page.locator('html')).not.toHaveAttribute('data-font')
    await shot(A.page, `r2-desktop-${who}-${lang}-next-person`)
    // and back: the first person's look comes back with their login
    await signOut(A.page)
    await signIn(A.page, who, lang)
    await expect(A.page.locator('html')).toHaveClass(/dark/)
    // tidy up for the next test: Reset display and the list's default columns
    await A.page.getByTestId('user-menu').click()
    await A.page.getByTestId('display-reset').click()
    if (list) {
      await A.page.goto('/' + list)
      await A.page.getByTestId('list-columns').locator('summary').click()
      await A.page.getByTestId('cols-reset').click()
    }
    await expect.poll(async () => Object.keys(await mine(A.page)).filter(k => k.startsWith('listcols.')).length, { timeout: 10_000 }).toBe(0)
    await expect.poll(async () => (await mine(A.page)).display?.dark ?? false, { timeout: 10_000 }).toBe(false)
    if (lang === 'en') {
      // the saved view is the person's own; put it away so the next run starts clean
      await A.page.request.put('/api/me/settings/views', { data: { json: JSON.stringify(null) } })
    }
    await A.ctx.close()
  })
}
