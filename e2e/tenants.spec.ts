import { test, expect, type Page } from '@playwright/test'

const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
// each company opens on the industry screen first; go straight on with what is picked
test.beforeEach(async ({ page }) => {
  await page.addLocatorHandler(page.getByTestId('industry-pick'), async () => { await page.getByTestId('industry-continue').click() })
  // the welcome tour opens a moment after the first sign-in; close it whenever it gets in the way
  await page.addLocatorHandler(page.getByTestId('tour'), async () => { await page.getByRole('button', { name: 'Skip tour' }).click() })
})

test('start screen promotes multi-company and signs up a new company with empty books', async ({ page }, info) => {
  await page.goto('/')
  await expect(page.getByTestId('mc-promo')).toContainText('Completely separate books')
  await expect(page.getByTestId('login-org-select')).toHaveValue('marwa')
  await shot(page, `180-login-multi-company-${info.project.name}`)
  await page.getByTestId('login-new-company').click()
  await page.getByTestId('su-name').fill('Blue Dune Trading')
  await expect(page.getByTestId('su-slug')).toHaveValue('blue-dune-trading')
  await shot(page, `181-signup-${info.project.name}`)
  await page.getByTestId('su-next').click()
  await page.getByTestId('su-plan-starter').click()
  await page.getByTestId('su-next').click()
  await page.getByTestId('su-next').click()
  await expect(page.getByTestId('su-error')).toContainText("owner's name")
  await page.getByTestId('su-owner').fill('Sara Ali')
  await page.getByTestId('su-email').fill('sara@bluedune.example')
  await page.getByTestId('su-start-blank').click()
  await page.getByTestId('su-next').click()
  await expect(page.getByTestId('su-review')).toContainText('Empty books')
  await page.getByTestId('su-create').click()
  // signed in to the new company as its owner
  await expect(page.getByTestId('org-switcher')).toContainText('Blue Dune Trading')
  await expect(page).toHaveURL(/org=blue-dune-trading/)
  await page.goto('/?org=blue-dune-trading#/settings/organization')
  await expect(page.getByTestId('iso-list')).toContainText('0 items')
  await expect(page.getByTestId('iso-list')).toContainText('0 customers')
  await expect(page.getByTestId('org-page')).toContainText('Starter')
  await shot(page, `182-organization-${info.project.name}`)
  // the original company's books are untouched
  await page.getByTestId('org-switcher').click()
  await shot(page, `183-org-switcher-${info.project.name}`)
  await page.getByTestId('org-marwa-coast').click()
  await expect(page.getByTestId('org-switcher')).toContainText('Marwa Coast Trading')
  await page.goto('/?org=marwa-coast#/settings/organization')
  await expect(page.getByTestId('iso-list')).not.toContainText('0 items')
  await expect(page.locator('.logo-org, .org-btn-name').first()).toContainText('Marwa Coast')
})

test('records stay in their own company', async ({ page }) => {
  await page.goto('/?org=marwa-coast')
  await page.getByTestId('login-owner').click()
  await page.goto('/?org=marwa-coast#/settings/company')
  const name = page.getByLabel('Company name').first()
  if (await name.count()) { await name.fill('Marwa Coast Trading Renamed'); await page.getByRole('button', { name: /save profile/i }).click() }
  // open another company: its own name, items and users
  await page.goto('/?org=gulf-build')
  await expect(page.getByTestId('login-org-select')).toHaveValue('gulfbuild')
  await page.getByTestId('login-owner').click()
  await expect(page.getByTestId('org-switcher')).toContainText('Gulf Build Contracting')
  await page.goto('/?org=gulf-build#/settings/users')
  // Users & Roles is a list now (edit opens each user): the first row is this company's owner
  const first = page.getByRole('row', { name: /Omar Farouk/ }).first()
  await expect(first).toContainText('Omar Farouk')
  await expect(first).toContainText('omar@gulfbuild.example')
  await expect(page.locator('main')).not.toContainText('marwacoast.example')
  await page.goto('/?org=gulf-build#/settings/organization')
  await expect(page.getByTestId('org-page')).not.toContainText('Renamed')
})

test('admin console: plans, suspend and reactivate a company', async ({ page }, info) => {
  await page.goto('/#/admin')
  await expect(page.getByTestId('akpi-total')).toHaveText('4')
  await expect(page.getByTestId('admin-row-desert-bloom')).toContainText('Suspended')
  await page.getByTestId('admin-row-al-noor-retail').click()
  await expect(page.getByTestId('admin-detail')).toContainText('Al Noor Home Retail')
  await shot(page, `184-admin-console-${info.project.name}`)
  await page.getByTestId('admin-plan').selectOption('business')
  await expect(page.getByTestId('admin-row-al-noor-retail')).toContainText('Business')
  await page.getByTestId('admin-suspend').click()
  await expect(page.getByTestId('admin-row-al-noor-retail')).toContainText('Suspended')
  // its users now see the suspended notice instead of the sign-in screen
  await page.goto('/?org=al-noor-retail#/')
  await expect(page.getByTestId('blocked')).toContainText('Suspended by the platform admin')
  await shot(page, `185-suspended-${info.project.name}`)
  await page.getByTestId('blocked-admin').click()
  await page.getByTestId('admin-row-al-noor-retail').click()
  await page.getByTestId('admin-reactivate').click()
  await page.getByTestId('admin-open-al-noor-retail').click()
  await expect(page.getByTestId('org-switcher')).toContainText('Al Noor Home Retail')
  await page.goto('/?org=al-noor-retail#/settings/organization')
  await expect(page.getByTestId('org-page')).toContainText('Business')
})

test('plan user limit blocks extra users', async ({ page }) => {
  await page.goto('/?org=al-noor-retail')
  await page.getByTestId('login-owner').click()
  await page.goto('/?org=al-noor-retail#/settings/users')
  await page.getByRole('button', { name: 'Add user' }).click()
  await expect(page.locator('.toast-err')).toContainText('Starter plan allows up to 5 active users')
})
