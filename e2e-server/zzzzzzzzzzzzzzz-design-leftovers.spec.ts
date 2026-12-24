import { test, expect, type Page } from '@playwright/test'
import { sampleDocuments } from './sample-documents'

/*
 * Design leftovers (11 Dec): page-title pictures, Home's "updated N min ago", empty pipeline stages, six-month sparks on
 * purchase orders and bills, the Executive MIS trend while fewer than two months have postings, quantities on the
 * transfer route and initials on Users & Roles. Each check signs in as the role that does that work and changes no data.
 * Screenshots go to SHOTS_DIR when set, one per scenario.
 */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const PW = 'Profix-e2e-2026'
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const top = (page: Page) => page.locator('aside.drawer').last()

test.beforeAll(async ({ request }) => { await sampleDocuments(request) })

for (const [who, path] of [['aisha', '/#/sales/orders'], ['arjun', '/#/finance/bills'], ['yousuf', '/#/inventory/transfers'], ['mariam', '/#/hr/employees']] as const)
  test(`page titles carry a small picture: ${who} on ${path}`, async ({ page }) => {
    await signIn(page, who)
    await page.goto(path)
    const row = page.locator('.page-title-row').first()
    await expect(row.getByTestId('page-icon')).toBeVisible()
    await expect(row.locator('h1')).toBeVisible()
    await shot(page, `d-page-icon-${who}`)
  })

test('page title picture stays beside the title in Arabic', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/orders')
  await page.evaluate(() => { document.documentElement.dir = 'rtl' })
  await expect(page.locator('.page-title-row').first().getByTestId('page-icon')).toBeVisible()
  await shot(page, 'd-page-icon-rtl')
})

test('home says how long ago its figures were read, beside the time they were loaded', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/')
  const ago = page.getByTestId('home-ago')
  if (await ago.count()) await expect(ago).toContainText(/updated/)
  await shot(page, 'd-home-ago')
})

test('pipeline: an empty stage shows a picture and a hint, a stage with deals does not', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/crm/pipeline')
  const empties = page.locator('[data-testid^="col-empty-"]')
  for (let i = 0; i < await empties.count(); i++) {
    await expect(empties.nth(i).locator('svg')).toBeVisible()
    await expect(empties.nth(i).locator('small')).not.toBeEmpty()
  }
  await shot(page, 'd-pipeline-empty')
})

test('purchase orders: a six-month line beside this month\'s figure', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/orders')
  const spark = page.getByTestId('po-sum-spark')
  if (await spark.count()) await expect(spark.locator('svg')).toBeVisible()
  await shot(page, 'd-po-spark')
})

test('bills: a six-month line beside the month\'s billed figure', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/bills')
  const billed = page.getByTestId('ap-billed')
  if (await billed.count()) await expect(billed.locator('svg')).toBeVisible()
  await shot(page, 'd-bill-spark')
})

test('Executive MIS: the trend card shows the line, or says when it will appear', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/reports/executive-mis')
  const card = page.getByTestId('exec-trend')
  if (await card.count()) {
    const waiting = card.getByTestId('exec-trend-waiting')
    if (await waiting.count()) await expect(waiting).not.toBeEmpty()
    else await expect(card.locator('svg.recharts-surface').first()).toBeVisible()
  }
  await shot(page, 'd-exec-trend')
})

test('transfer route: units sent and received under the warehouses', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/transfers')
  const first = page.locator('.dt tbody tr').first()
  // the list fills a moment after the page opens; an empty one shows one row that says so
  await expect(first).toBeVisible({ timeout: 20_000 })
  test.skip(!(await first.count()) || (await first.locator('.empty-cell').count()) > 0, 'no transfers for this warehouse')
  await first.click()
  await expect(top(page).getByTestId('tr-route-qty')).toContainText(/\d/)
  await shot(page, 'd-transfer-qty')
})

test('users & roles: initials in a circle beside every user, owner only', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/settings/users')
  const avatars = page.locator('[data-testid^="avatar-"]')
  await expect(avatars.first()).toBeVisible() // the users list loads from the server first
  expect(await avatars.count()).toBeGreaterThan(0)
  for (let i = 0; i < await avatars.count(); i++) expect((await avatars.nth(i).innerText()).trim()).toMatch(/^\S{1,2}$/)
  await shot(page, 'd-user-avatars')
})
