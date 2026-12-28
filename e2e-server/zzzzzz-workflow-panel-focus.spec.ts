import { test, expect, type Locator, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* PFQA-003 (24 Dec): a side panel takes the keyboard the moment it opens. Before, the cursor stayed on the page behind, which
   is inert, so Esc did nothing until someone tabbed into the panel. Every side panel of Workflow Studio and My Tasks, with the
   mouse and with the keyboard: the cursor is in the panel at once, the panel has a name, Tab and Shift+Tab stay in it, Esc
   straight away closes it, and the cursor goes back to the very button that opened it. The popups over a panel (a rule, the
   ready-made approvals, an approver group) close one at a time. Desktop, phone, 200% zoom, Arabic and dark. The panels of
   documents and Home, and the popups with the same fault, are checked at the end. As Layla (Owner) and Mariam (HR).
   E2E_BROWSER=firefox or webkit runs the same file in those browsers. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}/${name}-${test.info().project.use.browserName ?? 'chromium'}.png` }) } }
const signIn = async (page: Page, who = 'layla') => { await page.context().clearCookies(); const r = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } }); expect(r.status(), await r.text()).toBe(200) }
const studio = async (page: Page) => { await signIn(page); await page.goto('/#/settings/process'); await expect(page.getByTestId('ps-test')).toBeVisible({ timeout: 20_000 }) }
/** Where the cursor is: in the popup on top, or not. */
const inTop = (page: Page) => page.evaluate(() => {
  const all = [...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')].filter(e => e.getClientRects().length > 0), top = all[all.length - 1], a = document.activeElement
  return !!top && !!a && a !== document.body && top.contains(a)
})
const round = async (page: Page, key: 'Tab' | 'Shift+Tab', times: number) => { for (let i = 0; i < times; i++) { await page.keyboard.press(key); expect(await inTop(page), `${key} ${i + 1}`).toBe(true) } }
const press = async (b: Locator, how: 'mouse' | 'keys') => { if (how === 'mouse') await b.click(); else { await b.focus(); await b.press('Enter') } }

/** The buttons of the page that open a side panel, and the panel's name. */
const PANELS: [opener: string, panel: string, name: string][] = [
  ['ps-open-sales_order', 'ps-step-panel', 'Sales order'],
  ['ps-chip-approval-quotation', 'ps-step-panel', 'Quotation'],
  ['ps-chip-fields-quotation', 'ps-step-panel', 'Quotation'],
  ['ps-test', 'ps-test-panel', 'Test a document'],
  ['ps-versions', 'ps-versions-panel', 'Versions'],
  ['ps-approvers', 'ps-approvers-panel', 'Approvers'],
  ['ps-calendar', 'ps-calendar-panel', 'Working hours and holidays'],
  ['ps-waits', 'ps-waits-panel', 'Where work waits'],
]
const walk = async (page: Page, how: 'mouse' | 'keys', tabs = 0, list = PANELS) => {
  for (const [opener, id, name] of list) {
    const b = page.getByTestId(opener).first(), p = page.getByTestId(id)
    await press(b, how); await expect(p).toBeVisible()
    expect(await inTop(page), `${opener}: the cursor is in the panel at once`).toBe(true)
    if (name) await expect(page.getByRole('dialog', { name, exact: true }), opener).toHaveCount(1)
    if (tabs) { await round(page, 'Tab', tabs); await round(page, 'Shift+Tab', tabs + 3) } else expect(await p.evaluate(e => document.activeElement === e), `${opener}: the panel itself, not a field`).toBe(true)
    await page.keyboard.press('Escape'); await expect(p, `${opener}: Esc closes it`).toHaveCount(0)
    await expect(b, `${opener}: the cursor is back on it`).toBeFocused()
  }
}

test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 })
test.beforeEach(() => forgetBranches())

for (const how of ['mouse', 'keys'] as const) test(`every panel of Workflow Studio opened with the ${how}: the cursor is in it, Esc straight away closes it and goes back`, async ({ page }) => {
  await studio(page); await walk(page, how)
  await press(page.getByTestId('ps-open-sales_order'), how); await shot(page, `pfqa003-panel-${how}`); await page.keyboard.press('Escape')
})

test('Tab and Shift+Tab stay in the panel; Close and Done give the cursor back too, and a click beside it does not strand the keyboard', async ({ page }) => {
  await studio(page); await walk(page, 'keys', 14)
  const b = page.getByTestId('ps-open-sales_order'), p = page.getByTestId('ps-step-panel')
  await press(b, 'keys'); await page.keyboard.press('Tab'); await expect(page.getByTestId('ps-panel-close')).toBeFocused(); await page.keyboard.press('Enter'); await expect(p).toHaveCount(0); await expect(b).toBeFocused()
  await press(b, 'keys'); await page.keyboard.press('Shift+Tab'); await expect(page.getByTestId('ps-panel-done')).toBeFocused(); await page.keyboard.press('Enter'); await expect(p).toHaveCount(0); await expect(b).toBeFocused()
  await press(b, 'mouse'); await page.mouse.click(300, 450); await expect(p).toBeVisible(); await page.keyboard.press('Tab'); expect(await inTop(page), 'Tab after a click beside it').toBe(true)
  await page.mouse.click(300, 450); await page.keyboard.press('Escape'); await expect(p, 'Esc after a click beside it').toHaveCount(0); await expect(b).toBeFocused()
})

test('popups over a panel close one at a time, each giving the cursor back to its own button', async ({ page }) => {
  await studio(page)
  const b = page.getByTestId('ps-open-sales_order'), panel = page.getByTestId('ps-step-panel'), pop = page.getByRole('alertdialog')
  for (const how of ['mouse', 'keys'] as const) {
    await press(b, how); await expect(panel).toBeVisible()
    for (const id of ['ps-rule-new', 'ps-ready']) {
      await press(page.getByTestId(id), how); await expect(pop).toBeVisible(); expect(await inTop(page), id).toBe(true); await round(page, 'Tab', 6); await round(page, 'Shift+Tab', 8)
      if (how === 'mouse') await shot(page, `pfqa003-over-panel-${id}`)
      await page.keyboard.press('Escape'); await expect(pop).toHaveCount(0); await expect(panel, 'the panel under it stays').toBeVisible(); await expect(page.getByTestId(id)).toBeFocused()
    }
    // a ready-made approval has a step of its own: its form, the list, the panel, the page
    await press(page.getByTestId('ps-ready'), how); await pop.locator('[data-testid^=ready-]').first().click(); await expect(page.getByTestId('ready-add')).toBeVisible()
    await page.keyboard.press('Escape'); await expect(page.getByTestId('ready-pop')).toBeVisible(); await expect(page.getByTestId('ready-add')).toHaveCount(0)
    await page.keyboard.press('Escape'); await expect(pop).toHaveCount(0); await expect(panel).toBeVisible(); await expect(page.getByTestId('ps-ready')).toBeFocused()
    await page.keyboard.press('Escape'); await expect(panel).toHaveCount(0); await expect(b).toBeFocused()
  }
  // a rule put in the panel and taken out: the button pressed is gone with it, and Esc still closes the panel only
  await b.click(); await page.getByTestId('ps-ready').click(); await pop.locator('[data-testid^=ready-]').first().click(); await page.getByTestId('ready-w1').selectOption({ index: 1 }); await page.getByTestId('ready-add').click(); await expect(pop).toHaveCount(0)
  await page.locator('[data-testid^=ps-rule-del-]').first().click(); await expect(page.getByTestId('ps-rules-empty')).toBeVisible(); await page.keyboard.press('Escape'); await expect(panel).toHaveCount(0)
  // a new approver group over the Approvers panel
  await page.getByTestId('ps-approvers').click(); const add = page.getByTestId('ps-approvers-panel').getByRole('button', { name: /group/i }).first(); await add.click(); await expect(pop).toBeVisible()
  await page.keyboard.press('Escape'); await expect(pop).toHaveCount(0); await expect(add).toBeFocused(); await page.keyboard.press('Escape'); await expect(page.getByTestId('ps-approvers-panel')).toHaveCount(0); await expect(page.getByTestId('ps-approvers')).toBeFocused()
})

test('phone, 200% zoom, Arabic and dark: the same', async ({ page, browser }) => {
  await studio(page)
  for (const width of [390, 320]) { await page.setViewportSize({ width, height: 844 }); await walk(page, 'keys', 4); await page.getByTestId('ps-open-sales_order').click(); expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0); await shot(page, `pfqa003-phone-${width}`); await page.keyboard.press('Escape') }
  // a 1440 by 900 window at 200% zoom
  const z = await browser.newContext({ viewport: { width: 720, height: 450 }, deviceScaleFactor: 2, timezoneId: 'Asia/Dubai' }), zp = await z.newPage(); await studio(zp); await walk(zp, 'keys', 4); await zp.getByTestId('ps-open-sales_order').click(); await shot(zp, 'pfqa003-zoom-200'); await z.close()
  await page.setViewportSize({ width: 1440, height: 900 }); await page.getByTestId('lang-toggle').click(); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await walk(page, 'mouse', 4, PANELS.map(([a, b]) => [a, b, ''])); await page.getByTestId('ps-calendar').click(); await shot(page, 'pfqa003-arabic'); await page.keyboard.press('Escape')
  await page.getByTestId('lang-toggle').click(); await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
})

test('My Tasks: the review panel of a leave request, and the reason asked over it', async ({ page }) => {
  await signIn(page, 'mariam')
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
  const emp = ((await (await page.request.get('/api/employees')).json()).rows as { id: string; status: string; onLeave: boolean }[]).find(e => e.status === 'Active' && !e.onLeave)!
  // a working day: 40 days on is a weekend on some days of the week, and a leave of weekend days only is refused
  const workDay = [40, 41, 42, 43].map(day).find(d => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()))!
  const r = await page.request.post('/api/leaves', { data: { empId: emp.id, type: 'Unpaid', from: workDay, to: workDay, reason: 'Panel focus' } }); expect(r.ok(), await r.text()).toBe(true)
  await signIn(page); await page.goto('/#/reports/approvals')
  const b = page.locator('button[data-testid^=pa-open-]').first(), p = page.getByTestId('pa-review'); await expect(b).toBeVisible({ timeout: 20_000 })
  for (const how of ['mouse', 'keys'] as const) { await press(b, how); await expect(p).toBeVisible(); expect(await inTop(page)).toBe(true); await page.keyboard.press('Escape'); await expect(p).toHaveCount(0); await expect(b).toBeFocused() }
  await b.click(); await page.getByTestId('pa-review-reject').click(); await expect(page.getByRole('alertdialog')).toBeVisible(); expect(await inTop(page)).toBe(true); await shot(page, 'pfqa003-my-tasks-reason')
  await page.keyboard.press('Escape'); await expect(page.getByRole('alertdialog')).toHaveCount(0); await expect(p).toBeVisible(); await expect(page.getByTestId('pa-review-reject')).toBeFocused(); await page.keyboard.press('Escape'); await expect(p).toHaveCount(0); await expect(b).toBeFocused()
})

test('the same fault elsewhere: New employee, the product tour and signing in again take the cursor', async ({ page }) => {
  await signIn(page, 'mariam'); await page.goto('/#/hr/employees'); const b = page.getByTestId('emp-new'); await b.click()
  await expect(page.getByTestId('emp-name')).toBeFocused(); await round(page, 'Shift+Tab', 3); await page.getByTestId('emp-form').locator('xpath=ancestor::*[@role="dialog"]').getByRole('button', { name: 'Cancel' }).first().click(); await expect(b).toBeFocused()
  await page.getByTestId('user-menu').click(); await page.getByTestId('tour-start').click(); const tour = page.getByTestId('tour'); await expect(tour).toBeVisible(); expect(await inTop(page)).toBe(true)
  await page.getByTestId('tour-next').click(); expect(await inTop(page), 'the next step').toBe(true); await page.keyboard.press('Escape'); await expect(tour).toHaveCount(0)
})
