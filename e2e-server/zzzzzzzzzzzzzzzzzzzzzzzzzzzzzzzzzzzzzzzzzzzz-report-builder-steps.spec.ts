import { test, expect, devices, type Browser, type Page } from '@playwright/test'

/* Report Builder, step by step (20 Dec, from the ServiceDesk Custom Report page the user shared). The builder opens on
   five folding steps with only Step 1 open: pick columns between two lists (add, remove, move up and down), filters,
   grouping, the summary type and a chart, then Run report folds the steps and shows the result, and Cancel goes back
   to the Report library. The drag-and-drop layout stays one click away and is remembered. On a desktop, an arrow slides
   the settings panel away and a tab brings it back. Checked in every role, on a desktop, an Android phone (Pixel 7) and
   an iPhone-sized screen (iPhone 15), in English and Arabic. The iPhone size runs on Chromium here (no WebKit). */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const BASE = 'http://localhost:4100'
const ROLES = ['layla', 'yousuf', 'aisha', 'arjun', 'mariam'] as const
const strip = (d: (typeof devices)[string]) => { const { defaultBrowserType: _, ...rest } = d; return rest }
const DEVICES = { desktop: { viewport: { width: 1440, height: 900 } }, android: strip(devices['Pixel 7']), iphone: strip(devices['iPhone 15']) } as const
type Dev = keyof typeof DEVICES

async function open(browser: Browser, dev: Dev) {
  // no saved builder layout: the default must be the steps
  const ctx = await browser.newContext({ ...DEVICES[dev], baseURL: BASE, timezoneId: 'Asia/Dubai', reducedMotion: 'reduce',
    storageState: { cookies: [], origins: [{ origin: BASE, localStorage: [{ name: 'profix.e2e.openAfterSave', value: '1' }] }] } })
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
const values = (page: Page, id: string) => page.getByTestId(id).locator('option').evaluateAll(os => os.map(o => (o as HTMLOptionElement).value))
const bodyOpen = (page: Page, n: number) => page.locator(`#rb-step-${n}`)

for (const dev of Object.keys(DEVICES) as Dev[]) {
  const phone = dev !== 'desktop'
  for (const who of ROLES) for (const lang of ['en', 'ar'] as const) {
    test(`report builder steps · ${dev} · ${who} · ${lang}`, async ({ browser }) => {
      test.setTimeout(180_000)
      const { ctx, page } = await open(browser, dev)
      const errors: string[] = []
      page.on('pageerror', e => errors.push(String(e)))
      await signIn(page, who, lang)
      const tag = `${who}-${lang}-${dev}`
      await page.goto('/#/reports/builder')
      if (!(await page.getByTestId('rb-save').waitFor({ timeout: 10_000 }).then(() => true, () => false))) {
        test.info().annotations.push({ type: 'no builder', description: `${who} has no report builder` })
        await shot(page, `steps-${tag}-no-builder`); expect(errors).toEqual([]); await ctx.close(); return
      }
      // opens step by step, with only Step 1 open, and the drag-and-drop layout one click away
      await expect(page.getByTestId('rb-steps')).toBeVisible()
      await expect(page.getByTestId('rb-design')).toHaveCount(0)
      await expect(page.getByTestId('rb-view-steps')).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByTestId('rb-view-design')).toHaveAttribute('aria-pressed', 'false')
      await expect(bodyOpen(page, 1)).toBeVisible()
      for (const n of [2, 3, 4, 5]) await expect(bodyOpen(page, n)).toHaveCount(0)
      await expect(page.getByTestId('rb-step-1-toggle')).toContainText(lang === 'en' ? 'Step 1' : 'الخطوة')
      await shot(page, `steps-${tag}-01-open`)

      // Step 1: the two lists. Add and remove are offered only once something is picked
      const disp0 = await values(page, 'rb-display')
      const avail0 = await values(page, 'rb-avail')
      expect(avail0.length).toBeGreaterThan(1)
      await expect(page.getByTestId('rb-cols-add')).toBeDisabled()
      await expect(page.getByTestId('rb-cols-remove')).toBeDisabled()
      await expect(page.getByTestId('rb-cols-up')).toBeDisabled()
      const two = avail0.slice(0, 2)
      await page.getByTestId('rb-avail').selectOption(two)
      await expect(page.getByTestId('rb-cols-add')).toBeEnabled()
      await page.getByTestId('rb-cols-add').click()
      await expect.poll(() => values(page, 'rb-display')).toEqual([...disp0, ...two])
      await expect(page.getByTestId('rb-cols-add')).toBeDisabled()
      expect(await values(page, 'rb-avail')).not.toContain(two[0])
      // move the last one up, then down again
      await page.getByTestId('rb-display').selectOption([two[1]!])
      await expect(page.getByTestId('rb-cols-down')).toBeDisabled()
      await page.getByTestId('rb-cols-up').click()
      await expect.poll(() => values(page, 'rb-display')).toEqual([...disp0, two[1], two[0]])
      await shot(page, `steps-${tag}-02-columns`)
      await page.getByTestId('rb-cols-down').click()
      await expect.poll(() => values(page, 'rb-display')).toEqual([...disp0, ...two])
      // remove both again
      await page.getByTestId('rb-display').selectOption(two)
      await page.getByTestId('rb-cols-remove').click()
      await expect.poll(() => values(page, 'rb-display')).toEqual(disp0)
      await expect(page.getByTestId('rb-cols-remove')).toBeDisabled()
      // a double-click moves a column across too
      await page.getByTestId('rb-avail').locator(`option[value="${two[0]}"]`).dblclick()
      await expect.poll(() => values(page, 'rb-display')).toEqual([...disp0, two[0]])
      await page.getByTestId('rb-display').locator(`option[value="${two[0]}"]`).dblclick()
      await expect.poll(() => values(page, 'rb-display')).toEqual(disp0)

      // Step 2: a filter can be added and taken off, and the record count comes back
      const count0 = (await page.getByTestId('rb-count').textContent()) ?? ''
      await page.getByTestId('rb-step-2-toggle').click()
      await expect(bodyOpen(page, 2)).toBeVisible()
      await page.getByTestId('rb-s-add-filter').click()
      await expect(page.getByTestId('rb-s-cond-field-0')).toBeVisible()
      await shot(page, `steps-${tag}-03-filter`)
      await page.getByTestId('rb-s-cond-remove-0').click()
      await expect(page.getByTestId('rb-s-cond-field-0')).toHaveCount(0)
      await expect(page.getByTestId('rb-count')).toHaveText(count0)

      // Step 3: group by the first field offered, with records under each group as a choice
      await page.getByTestId('rb-step-3-toggle').click()
      const groupOpts = (await values(page, 'rb-s-group')).filter(Boolean)
      let grouped = ''
      if (groupOpts.length) {
        grouped = groupOpts[0]!
        await page.getByTestId('rb-s-group').selectOption(grouped)
        await expect(page.getByTestId(`rb-s-group-chip-${grouped}`)).toBeVisible()
        await expect(page.getByTestId('rb-s-summary')).toBeVisible()
        await page.getByTestId('rb-s-detailed').check()
        await expect(page.getByTestId('rb-s-detailed')).toBeChecked()
        await page.getByTestId('rb-s-summary').check()
        await shot(page, `steps-${tag}-04-group`)
      }

      // Step 4: the summary type and how to show the report; a matrix turns on and off
      await page.getByTestId('rb-step-4-toggle').click()
      await expect(bodyOpen(page, 4)).toBeVisible()
      await expect(page.getByTestId('rb-s-shape-normal')).toBeChecked()
      if (await page.getByTestId('rb-s-shape-matrix').count()) {
        await page.getByTestId('rb-s-shape-matrix').check()
        await expect(page.getByTestId('rb-matrix-chip')).toBeVisible()
        await expect(page.getByTestId('rb-s-matrix-rows')).toBeVisible()
        await shot(page, `steps-${tag}-05-matrix`)
        await page.getByTestId('rb-s-shape-normal').check()
        await expect(page.getByTestId('rb-matrix-chip')).toHaveCount(0)
      }

      // Step 5: a chart when the report is grouped; otherwise a hint that points to Step 3
      await page.getByTestId('rb-step-5-toggle').click()
      await expect(bodyOpen(page, 5)).toBeVisible()
      if (grouped) {
        await page.getByTestId('rb-s-chart').selectOption('bar')
        await expect(page.getByTestId('rb-chartcard')).toBeVisible()
        await expect(page.getByTestId('rb-s-chart-of')).toBeVisible()
      } else await expect(bodyOpen(page, 5).locator('.rb-hint')).toBeVisible()
      await shot(page, `steps-${tag}-06-chart`)

      // Run report folds every step, each fold shows a short summary, and the result comes into view
      await page.getByTestId('rb-run').click()
      for (const n of [1, 2, 3, 4, 5]) {
        await expect(bodyOpen(page, n)).toHaveCount(0)
        await expect(page.getByTestId(`rb-step-${n}-toggle`)).toHaveAttribute('aria-expanded', 'false')
      }
      await expect(page.getByTestId('rb-step-1-toggle').locator('.rb-step-sum')).not.toBeEmpty()
      await expect(page.locator('#rb-result')).toBeInViewport({ timeout: 5_000 })
      await shot(page, `steps-${tag}-07-run`)

      // the drag-and-drop layout is one click away, remembered on this device, and the steps come back the same way
      await page.getByTestId('rb-view-design').click()
      await expect(page.getByTestId('rb-design')).toBeVisible()
      await expect(page.getByTestId('rb-steps')).toHaveCount(0)
      await page.reload()
      await expect(page.getByTestId('rb-design')).toBeVisible({ timeout: 15_000 })
      await shot(page, `steps-${tag}-08-dragdrop`)
      await page.getByTestId('rb-view-steps').click()
      await expect(page.getByTestId('rb-steps')).toBeVisible()

      // the arrow on the settings panel: on a desktop it slides the panel away for a wider builder, and the tab brings it back
      if (!phone) {
        const w0 = (await page.getByTestId('rb-steps').boundingBox())!.width
        await page.getByTestId('rb-side-slide').click()
        await expect(page.getByTestId('rb-source')).toHaveCount(0)
        await expect(page.getByTestId('rb-side-open')).toBeVisible()
        await expect.poll(async () => (await page.getByTestId('rb-steps').boundingBox())!.width).toBeGreaterThan(w0 + 150)
        await shot(page, `steps-${tag}-09-panel-away`)
        await page.getByTestId('rb-side-open').focus()
        await page.keyboard.press('Enter')
        await expect(page.getByTestId('rb-source')).toBeVisible()
        await expect(page.getByTestId('rb-side-open')).toHaveCount(0)
      } else {
        await expect(page.getByTestId('rb-side-slide')).toBeHidden()
        // nothing on the page is wider than the phone
        const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
        expect(over).toBeLessThanOrEqual(1)
      }

      // Cancel goes back to the Report library
      await page.getByTestId('rb-cancel').click()
      await expect(page.getByTestId('report-hub')).toBeVisible({ timeout: 15_000 })
      expect(errors).toEqual([])
      await ctx.close()
    })
  }
}
