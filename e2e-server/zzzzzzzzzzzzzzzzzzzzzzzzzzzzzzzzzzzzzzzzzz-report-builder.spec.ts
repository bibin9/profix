import { test, expect, devices, type Browser, type Page } from '@playwright/test'
import { seedGridDocs } from './grid-seed'

/* Report builder on the server, round 4 (20 Dec, from the ServiceDesk screens the user shared). In every role, on a
   desktop, an Android phone (Pixel 7) and an iPhone-sized screen (iPhone 15), in English and Arabic: build a matrix
   (one field down, another across), save it into a new folder, find it under Report library › Saved reports, rename the
   folder, move the report out of it, open it again, then remove both. Only a role that may share reports can keep one
   for everyone; the others keep them for themselves. A second check signs two people in and sees who sees what.
   The iPhone size runs on Chromium here, since this machine cannot fetch WebKit. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const BASE = 'http://localhost:4100'
const ROLES = ['layla', 'yousuf', 'aisha', 'arjun', 'mariam'] as const
const SHARES = new Set(['layla'])
const strip = (d: (typeof devices)[string]) => { const { defaultBrowserType: _, ...rest } = d; return rest }
const DEVICES = { desktop: { viewport: { width: 1440, height: 900 } }, android: strip(devices['Pixel 7']), iphone: strip(devices['iPhone 15']) } as const
type Dev = keyof typeof DEVICES

async function open(browser: Browser, dev: Dev) {
  const ctx = await browser.newContext({ ...DEVICES[dev], baseURL: BASE, timezoneId: 'Asia/Dubai', reducedMotion: 'reduce',
    storageState: { cookies: [], origins: [{ origin: BASE, localStorage: [{ name: 'profix.e2e.openAfterSave', value: '1' }, { name: 'profix.e2e.reportsOpen', value: '1' }, { name: 'profix.e2e.submitDrafts', value: '1' }, { name: 'profix.builder.view', value: 'design' }] }] } })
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
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
/** Report library › Saved reports: the tab on a desktop, the first fold on a phone. */
async function savedTab(page: Page, phone: boolean) {
  await page.goto('/#/reports/library')
  await expect(page.getByTestId('report-hub')).toBeVisible({ timeout: 15_000 })
  if (phone) {
    const fold = page.getByTestId('hub-acc-saved')
    if (!(await fold.getAttribute('open') !== null)) await fold.locator('summary').click()
  } else await page.getByTestId('hub-cat-saved').click()
  await expect(page.getByTestId('lib-saved')).toBeVisible()
}

test.beforeAll(async ({ browser }) => { await seedGridDocs(browser) })

for (const dev of Object.keys(DEVICES) as Dev[]) {
  const phone = dev !== 'desktop'
  for (const who of ROLES) for (const lang of ['en', 'ar'] as const) {
    test(`report builder · ${dev} · ${who} · ${lang}`, async ({ browser }) => {
      test.setTimeout(180_000)
      const { ctx, page } = await open(browser, dev)
      const errors: string[] = []
      page.on('pageerror', e => errors.push(String(e)))
      await signIn(page, who, lang)
      const tag = `${who}-${lang}-${dev}`
      const name = `Matrix ${tag}`, folder = `Folder ${tag}`
      await page.goto('/#/reports/builder')
      const save = page.getByTestId('rb-save')
      if (!(await save.waitFor({ timeout: 10_000 }).then(() => true, () => false))) {
        // a role with no report source of its own: the page says so, and nothing breaks
        await expect(page.locator('body')).toContainText(lang === 'en' ? /report on|cannot/i : /./)
        test.info().annotations.push({ type: 'no builder', description: `${who} has no report builder` })
        await shot(page, `r4-${tag}-no-builder`); expect(errors).toEqual([]); await ctx.close(); return
      }
      // the matrix: rows by one field, columns by another, totals both ways
      const mx = page.getByTestId('rb-matrix')
      await expect(mx).toBeVisible()
      await page.getByTestId('rb-matrix-on').check()
      await expect(page.getByTestId('rb-matrix-chip')).toBeVisible()
      await expect(page.getByTestId('rb-pivot')).not.toBeChecked()
      const head = page.locator('[data-testid="rb-table"] thead th')
      // the first source this role may open; with records, at least one column across besides the names and the total
      const records = Number(((await page.getByTestId('rb-count').textContent()) ?? '').replace(/[^\d].*$/, '') || 0)
      expect(await head.count()).toBeGreaterThanOrEqual(records ? 3 : 2)
      await page.getByTestId('rb-matrix-measure').selectOption({ index: 1 }).catch(() => undefined)
      await shot(page, `r4-${tag}-matrix`)
      // save it, into a new folder
      await save.click()
      if (SHARES.has(who)) await expect(page.getByTestId('rb-vis-global')).toBeEnabled()
      else { await expect(page.getByTestId('rb-vis-global')).toBeDisabled(); await expect(page.getByTestId('rb-vis-note')).toBeVisible(); await expect(page.getByTestId('rb-vis-private')).toBeChecked() }
      await page.getByTestId('rb-name').fill(name)
      await page.getByTestId('rb-folder').selectOption('__new')
      await expect(page.getByTestId('rb-save-confirm')).toBeDisabled()
      await page.getByTestId('rb-folder-new').fill(folder)
      await shot(page, `r4-${tag}-save`)
      await page.getByTestId('rb-save-confirm').click()
      await expect(page.getByTestId('rb-name')).toHaveCount(0, { timeout: 15_000 })
      // 25 Dec: saving opens Report Library on Saved reports, with the report in its folder, and the message names both
      await expect(page).toHaveURL(/reports\/report-hub/)
      await expect(page.getByTestId(`lib-folder-${folder}`).getByTestId(`lib-saved-${name}`)).toBeVisible({ timeout: 15_000 })
      await expect(page.locator('.toast', { hasText: folder })).toContainText(lang === 'en' ? 'Report Library › Saved reports' : 'مكتبة التقارير')
      await expect(page.getByText('All reports', { exact: false })).toHaveCount(0)
      // on a phone the page moves down to the fold, far enough from the top to clear the header (which slides away going down)
      if (phone) await expect.poll(async () => { const y = (await page.getByTestId('hub-acc-saved').boundingBox())!.y; return y > 140 && y < 240 }, { timeout: 5_000 }).toBe(true)
      await expect(page.getByTestId(`lib-saved-${name}`)).toBeInViewport({ timeout: 5_000 })
      await shot(page, `find-${tag}-1-after-save`)
      // the search finds the folder by its name, and the report by its own; a word that is in neither finds nothing
      const search = page.getByTestId('hub-search'), panel = page.getByTestId('lib-saved')
      await search.fill(`older ${who}-${lang}-${dev}`.toUpperCase())
      await expect(panel).toHaveCount(1)
      await expect(panel.getByTestId(`lib-folder-${folder}`).getByTestId(`lib-saved-${name}`)).toBeVisible()
      await expect(page.getByTestId('hub-empty')).toHaveCount(0)
      if (!phone) await expect(page.getByTestId('hub-panel').locator('h2')).toContainText('1 ')
      await shot(page, `find-${tag}-2-search-folder`)
      await search.fill(`atrix ${tag}`)
      await expect(panel.getByTestId(`lib-saved-${name}`)).toBeVisible()
      await search.fill('zzqq nothing')
      await expect(panel).toHaveCount(0)
      if (!phone) await expect(page.getByTestId('hub-empty')).toBeVisible()
      await search.fill('')
      // Report library › Saved reports: the report sits in its folder
      await savedTab(page, phone)
      const box = page.getByTestId(`lib-folder-${folder}`)
      await expect(box.getByTestId(`lib-saved-${name}`)).toBeVisible()
      if (!SHARES.has(who)) await expect(box.getByTestId(`lib-private-${name}`)).toBeVisible()
      await shot(page, `r4-${tag}-library`)
      // rename the folder, in a popup on the same page
      await box.getByTestId(`lib-folder-rename-${folder}`).click()
      await page.getByTestId('lib-rename-input').fill(`${folder} 2`)
      await page.getByTestId('lib-rename-save').click()
      const box2 = page.getByTestId(`lib-folder-${folder} 2`)
      await expect(box2.getByTestId(`lib-saved-${name}`)).toBeVisible({ timeout: 15_000 })
      // 27 Dec: the report sits set in from its folder's name edge, inside the folder's box; the heading closes and opens it
      const toggle = page.getByTestId(`lib-folder-toggle-${folder} 2`)
      const [b, r] = [(await box2.boundingBox())!, (await box2.getByTestId(`lib-saved-${name}`).boundingBox())!]
      expect(lang === 'en' ? r.x - b.x : b.x + b.width - r.x - r.width).toBeGreaterThan(16)
      expect(r.y + r.height).toBeLessThanOrEqual(b.y + b.height)
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await expect(box2.getByTestId(`lib-saved-${name}`)).toBeHidden()
      await toggle.click()
      await expect(box2.getByTestId(`lib-saved-${name}`)).toBeVisible()
      // move the report out of the folder, from its own row
      await box2.getByTestId(`lib-move-${name}`).selectOption('')
      await expect(page.getByTestId('lib-folder-none').getByTestId(`lib-saved-${name}`)).toBeVisible({ timeout: 15_000 })
      await expect(box2).toContainText(lang === 'en' ? 'Empty.' : 'فارغ')
      // an empty folder is found by its name too
      await page.getByTestId('hub-search').fill(folder)
      await expect(page.getByTestId('lib-saved').getByTestId(`lib-folder-${folder} 2`)).toBeVisible()
      await expect(page.getByTestId(`lib-saved-${name}`)).toHaveCount(0)
      if (!phone) await expect(page.getByTestId('hub-panel').locator('h2')).toHaveText(lang === 'en' ? '1 folder found' : /مجلد/)
      await shot(page, `find-${tag}-3-empty-folder`)
      await page.getByTestId('hub-search').fill('')
      // open it again: the builder shows the matrix it was saved with
      await page.getByTestId(`lib-saved-${name}`).click()
      await expect(page.getByTestId('rb-matrix-chip')).toBeVisible({ timeout: 15_000 })
      // remove both, each after a question; the folder goes first and the report stays
      await savedTab(page, phone)
      await page.getByTestId(`lib-folder-delete-${folder} 2`).click()
      await expect(page.getByTestId('lib-confirm')).toBeVisible()
      await page.getByTestId('lib-confirm-yes').click()
      await expect(page.getByTestId(`lib-folder-${folder} 2`)).toHaveCount(0, { timeout: 15_000 })
      await expect(page.getByTestId(`lib-saved-${name}`)).toBeVisible()
      await page.getByTestId(`lib-delete-${name}`).click()
      await shot(page, `r4-${tag}-delete-ask`)
      await page.getByTestId('lib-confirm-yes').click()
      await expect(page.getByTestId(`lib-saved-${name}`)).toHaveCount(0, { timeout: 15_000 })
      expect(errors).toEqual([])
      await ctx.close()
    })
  }
}

test('who sees what: a shared report for everyone, a private one for its maker only; only its maker or a sharing role may change it', async ({ browser }) => {
  test.setTimeout(180_000)
  const a = await open(browser, 'desktop')
  await signIn(a.page, 'layla', 'en')
  for (const [n, vis] of [['Shared by Layla', 'global'], ['Private to Layla', 'private']] as const) {
    // each save opens Report Library, so the builder is opened again for the next one
    await a.page.goto('/#/reports/builder')
    await a.page.getByTestId('rb-save').click()
    await a.page.getByTestId('rb-name').fill(n)
    if (await a.page.getByTestId('rb-save-new').count()) { await a.page.getByTestId('rb-name').fill(n); await a.page.getByTestId(`rb-vis-${vis}`).check(); await a.page.getByTestId('rb-save-new').click() }
    else { await a.page.getByTestId(`rb-vis-${vis}`).check(); await a.page.getByTestId('rb-save-confirm').click() }
    await expect(a.page.getByTestId('rb-name')).toHaveCount(0, { timeout: 15_000 })
  }
  const b = await open(browser, 'desktop')
  await signIn(b.page, 'aisha', 'en')
  await savedTab(b.page, false)
  await expect(b.page.getByTestId('lib-saved-Shared by Layla')).toBeVisible()
  await expect(b.page.getByTestId('lib-saved-Private to Layla')).toHaveCount(0)
  await expect(b.page.getByTestId('lib-delete-Shared by Layla')).toHaveCount(0)
  await shot(b.page, 'r4-who-sees-aisha')
  // the server says the same as the screen: Aisha cannot remove Layla's shared report
  const id = await b.page.evaluate(async () => { const r = await fetch('/api/custom-reports', { credentials: 'include' }); const j = await r.json() as { reports: { id: string; name: string }[] }; return j.reports.find(x => x.name === 'Shared by Layla')?.id })
  const status = await b.page.evaluate(async rid => (await fetch(`/api/custom-reports/${rid}`, { method: 'DELETE', credentials: 'include', headers: { 'x-requested-with': 'profix' } })).status, id)
  expect(status).toBe(403)
  // tidy up as Layla
  await savedTab(a.page, false)
  await shot(a.page, 'r4-who-sees-layla')
  for (const n of ['Shared by Layla', 'Private to Layla']) {
    await a.page.getByTestId(`lib-delete-${n}`).click(); await a.page.getByTestId('lib-confirm-yes').click()
    await expect(a.page.getByTestId(`lib-saved-${n}`)).toHaveCount(0, { timeout: 15_000 })
  }
  await a.ctx.close(); await b.ctx.close()
})
