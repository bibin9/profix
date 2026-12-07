import { test, expect, type Page } from '@playwright/test'

const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
test.beforeEach(async ({ page }) => { await page.addInitScript(() => { try { sessionStorage.setItem('qanat.auth', 'u1') } catch { /* ignore */ } }) })

/** The last working day before today: the day the sample punch log covers. */
function lastWorkday() {
  const d = new Date(); d.setHours(12)
  do d.setDate(d.getDate() - 1); while (d.getDay() === 0 || d.getDay() === 6)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

test('punching machine log to check-ins, then a site muster filled from it, approved to the project', async ({ page }, info) => {
  const day = lastWorkday()
  // ---- import the site device's punch log
  await page.goto('/#/hr/devices')
  await expect(page.getByRole('heading', { name: 'Punching Machines', level: 1 })).toBeVisible()
  await expect(page.getByTestId('dev-list')).toContainText('Al Barsha villa site')
  await page.getByTestId('imp-device').selectOption({ label: 'Al Barsha villa site' })
  await page.getByTestId('imp-sample').click()
  await expect(page.getByTestId('imp-summary')).toContainText('ZKTeco attendance log')
  const plan = page.getByTestId('imp-plan')
  await expect(plan).toContainText('Unknown ID')
  await expect(plan).toContainText('Bishnu Gurung')
  await expect(plan.getByText('New', { exact: true }).first()).toBeVisible()
  await shot(page, `220-punch-import-${info.project.name}`)
  await page.getByTestId('imp-go').click()
  await expect(page.locator('.toast').last()).toContainText('new days')
  await expect(page.getByTestId('imp-history')).toContainText('_attlog.dat')
  await expect(page.getByTestId('dev-unknown')).toContainText('77')
  // importing the same log again changes nothing
  await page.getByTestId('imp-sample').click()
  await expect(page.getByTestId('imp-go')).toBeDisabled()
  await expect(page.getByTestId('imp-plan')).toContainText('Already imported')

  // ---- the site muster for that day, filled from the device
  await page.goto('/#/hr/muster')
  await expect(page.getByRole('heading', { name: 'Site Muster', level: 1 })).toBeVisible()
  await page.getByTestId('mus-date').fill(day)
  const site = page.getByTestId('mus-site')
  const fit = await site.locator('option', { hasText: 'Al Barsha villa' }).getAttribute('value')
  await site.selectOption(fit!)
  await page.getByTestId('mus-start').click()
  await expect(page.locator('.toast').last()).toContainText('Muster started')
  const card = page.locator('[data-testid$="-fill"]').first()
  const tid = (await card.getAttribute('data-testid'))!.replace(/-fill$/, '')
  await card.click()
  await expect(page.locator('.toast').last()).toContainText('from the punching machine')
  const sheet = page.getByTestId(tid)
  await expect(sheet).toContainText('Bishnu Gurung')
  await expect(sheet).toContainText('06:50 – 19:40')
  // a half day for the second worker
  const half = sheet.locator('[data-testid$="-H"]').nth(1)
  await half.click()
  await expect(half).toHaveAttribute('aria-checked', 'true')
  await shot(page, `221-site-muster-${info.project.name}`)
  await page.getByTestId(`${tid}-submit`).click()
  await expect(page.locator('.toast').last()).toContainText('for approval')
  await page.getByTestId(`${tid}-approve`).click()
  await expect(page.locator('.toast').last()).toContainText('timesheet entries')
  await expect(page.getByTestId('mus-sites')).toContainText('Al Barsha villa')
  // the month goes to attendance for payroll
  await page.getByTestId('mus-sync').click()
  await expect(page.locator('.toast').last()).toContainText('Attendance updated for')
  await shot(page, `222-site-muster-approved-${info.project.name}`)

  // ---- the hours are on the project's timesheet, once
  await page.goto('/#/hr/checkins')
  await expect(page.getByTestId('chk-site')).not.toContainText('Bishnu Gurung')
})

test('site muster: a sheet waiting approval, marks and overtime on today\'s draft', async ({ page }, info) => {
  await page.goto('/#/hr/muster')
  await expect(page.getByTestId('mus-waiting')).toContainText(/[1-9]/)
  await expect(page.getByTestId('mus-list')).toContainText('Submitted')
  // today's draft for the fit-out site
  const tid = await page.locator('[data-testid$="-submit"]').first().getAttribute('data-testid')
  if (tid) {
    const id = tid.replace(/-submit$/, '')
    const sheet = page.getByTestId(id)
    await sheet.locator('[data-testid$="-A"]').first().click()
    await expect(sheet.locator('[data-testid$="-A"]').first()).toHaveAttribute('aria-checked', 'true')
  }
  await page.getByTestId('help-btn').click()
  await expect(page.getByTestId('help-panel')).toContainText('Fill from punching machine')
  await page.getByTestId('help-close').click()
  await shot(page, `223-site-muster-today-${info.project.name}`)
})
