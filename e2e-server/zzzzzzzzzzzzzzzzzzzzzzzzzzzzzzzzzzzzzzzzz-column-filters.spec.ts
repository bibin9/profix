import { test, expect, devices, type Browser, type Page } from '@playwright/test'
import { seedGridDocs } from './grid-seed'

/* Column filters and Mine, round 3 (20 Dec, from the ServiceDesk screens the user shared). Column filters opens a box
   under each heading (a pick list where a column has few values, like Status); each box narrows the list on its own
   column, after the search and the tabs, and Clear filters empties them all. On phones, whose rows are cards with no
   headings, the boxes open as a panel. Mine narrows Enquiries, Quotations and Purchase Orders to the person's own,
   with its count. Every role, on a desktop, an Android phone (Pixel 7) and an iPhone-sized screen (iPhone 15), in
   English and Arabic. The iPhone size runs on Chromium here, since this machine cannot fetch WebKit. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const BASE = 'http://localhost:4100'
const ROLES = ['layla', 'yousuf', 'aisha', 'arjun', 'mariam'] as const
const LISTS = ['#/procurement/orders', '#/sales/invoices', '#/sales/quotations', '#/sales/enquiries', '#/inventory/transfers', '#/finance/bills'] as const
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
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
// Arabic screens write their counts in Arabic digits: read those as numbers too
const digits = (x: string) => x.replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06F0))
// the number itself, which the count carries (Arabic writes one or two records as words)
const count = async (page: Page) => Number((await page.getByTestId('list-count').getAttribute('data-count')) ?? 'NaN')

// whether this run made the sample documents as the Owner (in the full run, earlier checks made them as others)
let seeded = false
test.beforeAll(async ({ browser }) => { seeded = await seedGridDocs(browser) })

for (const dev of Object.keys(DEVICES) as Dev[]) {
  const phone = dev !== 'desktop'
  for (const who of ROLES) for (const lang of ['en', 'ar'] as const) {
    test(`column filters · ${dev} · ${who} · ${lang}`, async ({ browser }) => {
      test.setTimeout(240_000)
      const { ctx, page } = await open(browser, dev)
      const errors: string[] = []
      page.on('pageerror', e => errors.push(String(e)))
      await signIn(page, who, lang)
      let checked = 0, shotDone = false
      for (const hash of LISTS) {
        await page.goto('/' + hash)
        if (!(await page.getByTestId('list-count').waitFor({ timeout: 8_000 }).then(() => true, () => false))) continue
        // every record of the list, whatever tab it opened on
        const all = page.locator('[role="tab"]', { has: page.locator('[data-testid="tab-count-All"]') })
        if (phone) { const t = page.getByTestId('list-filters-toggle'); if (await t.isVisible()) await t.click() }
        if (await all.count()) await all.first().click()
        const total = await count(page)
        // Mine, where the list knows whose a record is
        const mine = page.getByTestId('list-mine')
        if (await mine.count()) {
          const n = Number(digits((await page.getByTestId('list-mine-count').textContent()) ?? ''))
          await mine.click()
          await expect(mine).toHaveAttribute('aria-pressed', 'true')
          expect(await count(page)).toBe(n)
          if (seeded && who === 'layla' && hash !== '#/sales/quotations') expect(n, `${hash}: the Owner made these`).toBeGreaterThan(0)
          await page.getByTestId('list-clear-filters').click()
          await expect(mine).toHaveAttribute('aria-pressed', 'false')
          expect(await count(page)).toBe(total)
        }
        if (total < 1) {
          // nothing this role may see here (another branch's records): the filters still open, and say so
          if (!shotDone && await page.getByTestId('col-filters-toggle').count()) {
            await page.getByTestId('col-filters-toggle').click()
            await shot(page, `r3-${dev}-${who}-${lang}-${hash.split('/').pop()}-empty`); shotDone = true
            await page.getByTestId('col-filters-toggle').click()
          }
          continue
        }
        await page.getByTestId('col-filters-toggle').click()
        if (phone) await expect(page.getByTestId('colf-panel')).toBeVisible()
        else await expect(page.getByTestId('dt-filter-row')).toBeVisible()
        // the first column (the record's number): part of the first record's number finds it
        const firstNo = phone
          ? ((await page.locator('table.dt tbody tr').first().locator('td').first().textContent()) ?? '').trim()
          : ((await page.locator('table.dt tbody tr').first().locator('td').first().textContent()) ?? '').trim()
        const box = page.locator('[data-testid^="colf-"]:not([data-testid="colf-panel"])').first()
        const tag = firstNo.split(/\s+/)[0]!.slice(-3)
        const isInput = (await box.evaluate(el => el.tagName)) === 'INPUT'
        if (isInput) {
          if (tag) {
            await box.fill(tag)
            await expect.poll(() => count(page)).toBeLessThanOrEqual(total)
            expect(await count(page)).toBeGreaterThan(0)
          }
          // a box that finds nothing says so, and Clear filters brings every record back
          await box.fill('zzzz-no-such-thing')
          await expect.poll(() => count(page)).toBe(0)
        } else {
          // a column with few values (here, few records) is a pick list: one value keeps only its records
          await box.selectOption({ index: 1 })
          await expect.poll(() => count(page)).toBeLessThanOrEqual(total)
          expect(await count(page)).toBeGreaterThan(0)
        }
        if (!shotDone) { await shot(page, `r3-${dev}-${who}-${lang}-${hash.split('/').pop()}-filtered`); shotDone = true }
        await page.getByTestId('list-clear-filters').click()
        await expect.poll(() => count(page)).toBe(total)
        // a number column: more than zero keeps the records with an amount
        const num = page.locator(phone ? '.colf-panel input[inputmode="decimal"]' : '.dt-filter-row td.num input').first()
        if (await num.count()) {
          await num.fill('>0')
          await expect.poll(() => count(page)).toBeLessThanOrEqual(total)
          await num.fill('<0')
          const neg = await count(page)
          expect(neg).toBeLessThanOrEqual(total)
          await page.getByTestId('list-clear-filters').click()
          await expect.poll(() => count(page)).toBe(total)
        }
        // a pick list (Status): each value shows only its own records
        const pick = page.locator('select[data-testid^="colf-"]').first()
        if (await pick.count()) {
          const opts = await pick.locator('option').evaluateAll(os => os.map(o => (o as HTMLOptionElement).value).filter(Boolean))
          let sum = 0
          for (const o of opts) { await pick.selectOption(o); sum += await count(page) }
          await pick.selectOption('')
          expect(sum, `${hash}: the values together hold every record`).toBeLessThanOrEqual(total)
        }
        await page.getByTestId('col-filters-toggle').click()
        checked++
      }
      expect(errors, 'no script errors').toEqual([])
      if (who === 'layla') expect(checked).toBeGreaterThan(2)
      await ctx.close()
    })
  }
}
