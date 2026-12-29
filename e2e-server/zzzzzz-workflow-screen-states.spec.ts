import { test, expect, type Page } from '@playwright/test'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { forgetBranches } from './branch-memory'

/* The audit's screen states (24 Dec), 40 in each browser: Workflow Studio, a step's side panel, My Tasks and the review panel
   over it, at 1440, 1280, 768, 390 and 320 wide, in English on the light theme and in Arabic on the dark one. Language and
   theme are switched with the app's own controls, then the page itself is asked (html dir, the dark mark, the painted colours
   standing still) before anything is measured. Each state: nothing sticks out sideways, the cursor is in an open panel.
   With AXE_JS=<path to axe.min.js> each state is also scanned for WCAG 2 A and AA; STATES_OUT=<file> keeps the results.
   E2E_BROWSER=firefox or webkit runs the same file in those browsers. */
const PW = 'Profix-e2e-2026', SHOTS = process.env.SHOTS_DIR, AXE = process.env.AXE_JS, OUT = process.env.STATES_OUT
const WIDTHS = [1440, 1280, 768, 390, 320]
const signIn = async (page: Page, who = 'layla') => { await page.context().clearCookies(); const r = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } }); expect(r.status(), await r.text()).toBe(200) }
const H = { 'x-requested-with': 'profix' }
type Row = { browser: string; look: string; width: number; screen: string; over: number; dir: string | null; dark: boolean | null; axe: string[] }

/** The colours on screen have stopped changing: no running transition, and the same painted colours twice in a row. */
const painted = async (page: Page) => {
  const read = () => page.evaluate(() => [...document.querySelectorAll('body, main, h1, button, td, .section, [role="dialog"]')].slice(0, 60).map(e => { const c = getComputedStyle(e); return c.color + c.backgroundColor }).join() + document.getAnimations().filter(a => a.playState === 'running' && a.effect?.getComputedTiming().iterations !== Infinity).length)
  let last = ''; await expect.poll(async () => { const now = await read(); const still = now === last; last = now; return still }, { intervals: [150, 150, 150, 250] }).toBe(true)
}
async function look(page: Page, name: 'English light' | 'Arabic dark') {
  await page.setViewportSize({ width: 1440, height: 900 })
  const ar = name === 'Arabic dark', html = page.locator('html')
  if ((await html.getAttribute('dir') === 'rtl') !== ar) await page.getByTestId('lang-toggle').click()
  await page.getByTestId('user-menu').click(); const t = page.getByTestId('dark-toggle'); await expect(t).toBeVisible()
  if ((await t.getAttribute('aria-checked') === 'true') !== ar) await t.click(); else await page.keyboard.press('Escape')
  await expect(html).toHaveAttribute('dir', ar ? 'rtl' : 'ltr'); await expect(page.getByTestId('dark-toggle')).toHaveCount(0)
  // Safari's engine paints the old text colours for a moment after the switch, longer on a busy machine; they must arrive by themselves
  await expect.poll(() => isDark(page), { message: 'the colours of the theme arrive', timeout: 10_000 }).toBe(ar)
}
/** The dark mark is on the page and the heading is painted light: the theme is really there, not only chosen. */
const isDark = (page: Page) => page.evaluate(() => { const m = /(\d+)\D+(\d+)\D+(\d+)/.exec(getComputedStyle(document.querySelector('main h1') ?? document.body).color)!; const light = (+m[1]! + +m[2]! + +m[3]!) / 3 > 128; return document.documentElement.classList.contains('dark') === light ? light : null })

async function measure(page: Page, screen: string, lookName: string, width: number, panel?: string) {
  await painted(page)
  const at = `${screen}, ${lookName}, ${width}`, ar = lookName === 'Arabic dark'
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), dark = await isDark(page), dir = await page.locator('html').getAttribute('dir')
  if (panel) expect(await page.getByTestId(panel).evaluate(p => p.contains(document.activeElement)), `${at}: the cursor is in the panel`).toBe(true)
  let axe: string[] = []
  if (AXE) {
    await page.evaluate(readFileSync(AXE, 'utf8'))
    axe = await page.evaluate(async () => { const r = await (window as unknown as { axe: { run: (d: Document, o: object) => Promise<{ violations: { id: string; impact: string; nodes: { target: string[]; failureSummary: string }[] }[] }> } }).axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }); return r.violations.map(v => `${v.id} (${v.impact}) x${v.nodes.length}: ${v.nodes.slice(0, 3).map(n => `${n.target.join(' ')} ${n.failureSummary.split('\n')[1] ?? ''}`).join(' | ')}`) })
  }
  const row: Row = { browser: test.info().project.use.browserName ?? 'chromium', look: lookName, width, screen, over, dir, dark, axe }
  if (OUT) appendFileSync(OUT, `${JSON.stringify(row)}\n`)
  if (SHOTS && [1440, 390].includes(width)) await page.screenshot({ path: `${SHOTS}/states-${screen.toLowerCase().replaceAll(' ', '-')}-${ar ? 'ar-dark' : 'en-light'}-${width}-${test.info().project.use.browserName ?? 'chromium'}.png` })
  expect.soft(over, `${at}: nothing sticks out sideways`).toBeLessThanOrEqual(0); expect.soft(dir, at).toBe(ar ? 'rtl' : 'ltr'); expect.soft(dark, `${at}: the theme is really on`).toBe(ar); expect.soft(axe, `${at}: accessibility`).toEqual([])
}

test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 })
test.beforeEach(() => forgetBranches())

test.beforeAll(({}, info) => { if (OUT && !info.workerIndex) writeFileSync(OUT, '') })
test('all six flows are set up at their standard', async ({ page }) => {
  await signIn(page)
  const setup = await (await page.request.get('/api/process/setup')).json() as { templates: { flow: string; scopeKind: string; live: { definition: object } }[] }
  const company = setup.templates.filter(t => t.scopeKind === 'company')
  expect(company.map(t => t.flow).sort()).toEqual(['books', 'crm', 'masters', 'purchase', 'sales', 'transfer'])
  for (const t of company) expect(t.live.definition, `${t.flow} is at its standard`).toEqual({})
  // a leave request by HR, for the approver's My Tasks below
  await signIn(page, 'mariam')
  // four days in a row always hold a working day: two fell on a weekend when this ran on a Monday
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
  const emp = ((await (await page.request.get('/api/employees')).json()).rows as { id: string; status: string; onLeave: boolean }[]).find(e => e.status === 'Active' && !e.onLeave)!
  const r = await page.request.post('/api/leaves', { data: { empId: emp.id, type: 'Unpaid', from: day(40), to: day(43), reason: 'Screen states' }, headers: H }); expect(r.ok(), await r.text()).toBe(true)
})

for (const name of ['English light', 'Arabic dark'] as const) test(`${name}: four screens at five widths`, async ({ page }) => {
  test.setTimeout(300_000)
  await signIn(page); await page.goto('/#/settings/process'); await expect(page.getByTestId('ps-test')).toBeVisible({ timeout: 20_000 }); await look(page, name)
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/#/settings/process'); await expect(page.getByTestId('ps-test')).toBeVisible({ timeout: 20_000 }); await measure(page, 'Workflow Studio', name, width)
    await page.getByTestId('ps-open-sales_order').click(); await expect(page.getByTestId('ps-step-panel')).toBeVisible(); await measure(page, 'Step panel', name, width, 'ps-step-panel')
    await page.keyboard.press('Escape'); await expect(page.getByTestId('ps-step-panel')).toHaveCount(0)
    await page.goto('/#/reports/approvals'); const b = page.locator('button[data-testid^=pa-open-]').first(); await expect(b).toBeVisible({ timeout: 20_000 }); await measure(page, 'My Tasks', name, width)
    await b.click(); await expect(page.getByTestId('pa-review')).toBeVisible(); await measure(page, 'Review panel', name, width, 'pa-review')
    await page.keyboard.press('Escape'); await expect(page.getByTestId('pa-review')).toHaveCount(0)
  }
})
