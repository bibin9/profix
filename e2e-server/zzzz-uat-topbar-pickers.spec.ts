import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* The top bar's Quick Create button was removed on the user's request (9 Dec); its choices are under Transactions › Start new. */
const startNew = async (page: Page, name: string) => {
  await page.getByTestId('topnav-transactions').click()
  const open = page.locator('.tn-rail [aria-expanded="true"]')
  if (await open.count()) await open.first().click()
  await page.locator('[data-testid^="taside-qc-"]', { hasText: name }).click()
}


/* UAT feedback "branch and warehouse no need always" (9 Dec): a branch or warehouse picker with only one choice is not
   shown in the top bar (the one branch or warehouse is named instead, and the forms fill it in); a company with no
   branch gets "Set up your first branch", and a branch with no warehouse "Add a warehouse", each opening its popup.
   Checked as every role, in the sample company (many branches), a company with one branch and one with none. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, clip: { x: 0, y: 0, width: page.viewportSize()!.width, height: 260 } }) }
const signIn = async (page: Page, email: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(email.includes('@') ? email : `${email}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const switchTo = async (page: Page, companyId: string) => {
  expect((await page.request.post('/api/auth/switch', { data: { companyId } })).ok()).toBe(true)
  await page.goto('/')
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const newCompany = async (page: Page, name: string, branch?: { code: string; name: string; city: string }) => {
  const r = await page.request.post('/api/companies', { data: { name, ...(branch ? { branch } : {}) } })
  expect(r.ok()).toBe(true)
  return (await r.json() as { id: string }).id
}
const sfx = Date.now().toString(36).slice(-4).toUpperCase()
// the Owner's sign-in returns to the company last worked in: leave her in the sample company for the specs after these
test.afterEach(async ({ page }) => { await signIn(page, 'layla'); await switchTo(page, 'marwa') })

// a branch picked here is kept for the user (14 Dec); later tests start on the user's default again
test.afterEach(() => forgetBranches())

test('sample company: the Owner picks among branches; a branch with one warehouse names it instead of a picker', async ({ page }) => {
  await signIn(page, 'layla')
  await switchTo(page, 'marwa') // the Owner may have last worked in another company of the group
  await expect(page.getByTestId('branch-select')).toBeVisible()
  await expect(page.getByTestId('warehouse-select')).toBeVisible()
  await expect(page.getByTestId('branch-fixed')).toHaveCount(0)
  await shot(page, 'bw-10-owner-all-branches')
  await page.getByTestId('branch-select').selectOption({ label: 'Sharjah' })
  await expect(page.getByTestId('warehouse-select')).toHaveCount(0)
  await expect(page.getByTestId('warehouse-fixed')).toHaveText('Sharjah Branch Warehouse')
  await shot(page, 'bw-11-owner-sharjah-one-warehouse')
  await page.getByTestId('branch-select').selectOption({ label: 'Dubai' })
  await expect(page.getByTestId('warehouse-select')).toBeVisible()
  expect(await page.getByTestId('warehouse-select').locator('option').allInnerTexts()).toEqual(['All warehouses', 'Dubai Al Quoz Store', 'Dubai Main Warehouse'])
  await page.getByTestId('branch-select').selectOption('all')
})

test('every role in the sample company: a single-branch user sees the branch named, with no picker', async ({ page }) => {
  const shape: Record<string, string> = {}
  for (const who of ['layla', 'arjun', 'yousuf', 'aisha', 'mariam']) {
    await signIn(page, who)
    if (who === 'layla') await switchTo(page, 'marwa')
    const pick = await page.getByTestId('branch-select').count(), fixed = await page.getByTestId('branch-fixed').count()
    expect(pick + fixed).toBe(1)
    shape[who] = pick ? 'picker' : `fixed: ${await page.getByTestId('branch-fixed').innerText()}`
    await shot(page, `bw-12-role-${who}`)
  }
  // the Sharjah warehouse supervisor works in one branch with one warehouse: both are named, neither is a picker
  expect(shape.yousuf).toBe('fixed: Sharjah')
  await signIn(page, 'yousuf')
  await expect(page.getByTestId('warehouse-fixed')).toHaveText('Sharjah Branch Warehouse')
  await expect(page.getByTestId('warehouse-select')).toHaveCount(0)
  // and the documents still start in Sharjah
  await startNew(page, 'Stock Transfer')
  await expect(page.locator('.drawer').last()).toContainText('Sharjah')
})

test('a company with one branch: no pickers; the branch and its warehouse are named and a new invoice ships from it', async ({ page }) => {
  await signIn(page, 'layla')
  const id = await newCompany(page, `One Branch ${sfx}`, { code: `A${sfx}`, name: 'Ajman', city: 'Ajman' })
  await switchTo(page, id)
  await expect(page.getByTestId('branch-fixed')).toHaveText('Ajman')
  await expect(page.getByTestId('warehouse-fixed')).toHaveText('Ajman main store')
  await expect(page.getByTestId('branch-select')).toHaveCount(0)
  await expect(page.getByTestId('warehouse-select')).toHaveCount(0)
  await shot(page, 'bw-13-one-branch-company')
  await startNew(page, 'Sales Invoice')
  const d = page.locator('.drawer').last()
  await expect(d).toContainText('Ship from')
  await expect(d.locator('select').filter({ has: page.locator('option', { hasText: 'Ajman main store' }) }).first()).toHaveValue(/AJM|A/)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/bw-14-one-branch-invoice.png` })
})

test('a company with no branch: the Owner sets up the first branch and its warehouse from the top bar, then the pickers stay hidden', async ({ page }) => {
  await signIn(page, 'layla')
  const id = await newCompany(page, `No Branch ${sfx}`)
  await switchTo(page, id)
  await expect(page.getByTestId('branch-setup')).toBeVisible()
  await expect(page.getByTestId('branch-select')).toHaveCount(0)
  await expect(page.getByTestId('warehouse-select')).toHaveCount(0)
  await expect(page.getByTestId('warehouse-setup')).toHaveCount(0)
  await shot(page, 'bw-15-no-branch-setup-link')
  await page.getByTestId('branch-setup').click()
  await page.getByTestId('br-code').fill(`F${sfx}`)
  await page.getByTestId('br-name').fill('Fujairah')
  await page.getByTestId('br-city').fill('Fujairah')
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/bw-16-first-branch-popup.png` })
  await page.getByTestId('br-save').click()
  await expect(page.locator('.toast').last()).toContainText('Branch Fujairah created')
  // the button is gone once its step is done; the next step, a warehouse, takes its place
  await expect(page.getByTestId('branch-setup')).toHaveCount(0)
  await expect(page.getByTestId('branch-fixed')).toHaveText('Fujairah')
  await expect(page.getByTestId('warehouse-setup')).toBeVisible()
  await shot(page, 'bw-17-add-warehouse-link')
  await page.getByTestId('warehouse-setup').click()
  await page.getByTestId('wh-code').fill(`F${sfx}-MAIN`)
  await page.getByTestId('wh-name').fill('Fujairah store')
  await page.getByTestId('wh-save').click()
  await expect(page.locator('.toast').last()).toContainText('Warehouse Fujairah store created')
  await expect(page.getByTestId('warehouse-setup')).toHaveCount(0)
  await expect(page.getByTestId('warehouse-fixed')).toHaveText('Fujairah store')
  await shot(page, 'bw-18-no-branch-company-after-setup')
})

test('a company with no branch: a user who cannot add branches is told there is none, with no button; + New warehouse on an invoice opens', async ({ page }) => {
  await signIn(page, 'layla')
  const id = await newCompany(page, `Empty ${sfx}`)
  await switchTo(page, id)
  // + New warehouse from an invoice's Ship from, before any branch exists, opens the popup instead of failing
  await startNew(page, 'Sales Invoice')
  const inv = page.locator('.drawer').last()
  const shipFrom = inv.locator('select').filter({ has: page.locator('option', { hasText: '+ New warehouse' }) }).first()
  await shipFrom.selectOption({ label: '+ New warehouse…' })
  await expect(page.getByTestId('wh-name')).toBeVisible()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/bw-19-no-branch-new-warehouse-popup.png` })
  for (let k = 0; k < 4 && await page.locator('.drawer').count(); k++) await page.keyboard.press('Escape')
  const email = `sales.${sfx.toLowerCase()}@marwacoast.example`
  const r = await page.request.post('/api/users', { data: { email, name: 'Sam Sales', roleId: 'sales', branches: 'all', password: 'Sales-user-2026-ok' } })
  expect(r.ok(), await r.text()).toBe(true)
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(email)
  await page.getByTestId('login-password').fill('Sales-user-2026-ok')
  await page.getByTestId('login-submit').click()
  // a new user chooses their own password at the first sign-in
  await page.getByTestId('login-new-password').fill('Sam-own-pass-2026')
  await page.getByLabel('New password again').fill('Sam-own-pass-2026')
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('branch-none')).toHaveText('No branch yet')
  await expect(page.getByTestId('branch-setup')).toHaveCount(0)
  await shot(page, 'bw-20-no-branch-sales-user')
})
