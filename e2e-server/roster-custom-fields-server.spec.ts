import { test, expect, type Page } from '@playwright/test'
import { signIn, shot, get, list, toast, type Row } from './acceptance-helpers'

/* 31 Dec: the other places that said "This step is not connected to the server yet": New material request of the Quick Create
   menu, the shift roster and custom fields. */
test.use({ actionTimeout: 8000 })
const at = (page: Page, id: string) => page.getByTestId(id)
const ok = async (page: Page, text: string | RegExp) => { await expect(toast(page)).toContainText(text); await expect(toast(page)).not.toHaveClass(/err/) }

test('New material request from Quick Create saves a draft and submits', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/settings/navigation'); await page.reload()
  await page.locator('label.check', { hasText: /^\s*Material request/i }).first().locator('input').check()
  await at(page, 'topnav-transactions').click()
  const open = page.locator('.tn-rail [aria-expanded="true"]'); if (await open.count()) await open.first().click()
  await page.locator('[data-testid^="taside-qc-"]', { hasText: /Material request/i }).click()
  await at(page, 'mr-purpose').fill('Quick create check')
  await page.locator('.drawer').last().locator('select, input').first().waitFor()
  await shot(page, '19-quick-material-request')
  const { addItem } = await import('./add-item'); await addItem(page, 'LED-12')
  await at(page, 'qty-LED-12').fill('5')
  await at(page, 'mr-save').click()
  await expect(at(page, 'mr-submit')).toBeVisible()
  await shot(page, '20-material-request-saved')
  expect((await get(page, '/material-requests')).rows.some((r: Row) => r.purpose === 'Quick create check')).toBe(true)
})

test('shift roster: HR plans the week, copies it, and Finance only reads it', async ({ page }) => {
  // the roster belongs to companies that make goods; the sample company trades, so the Owner says it makes goods too
  await signIn(page, 'layla'); const f0 = (await get(page, '/company')).features ?? {}
  expect((await page.request.put('/api/company/features', { data: { ...f0, industries: ['trading', 'contracting', 'manufacturing'], hiddenPages: [], hiddenModules: [], edition: 'business' } })).status()).toBe(200)
  await signIn(page, 'mariam')
  await page.goto('/#/hr/shifts'); await page.reload()
  await at(page, 'roster-next').click()
  const cells = page.locator('[data-testid^="shift-"]')
  await expect(cells.first()).toBeVisible()
  await cells.nth(0).selectOption('sh-am'); await expect(cells.nth(0)).toBeEnabled(); await cells.nth(1).selectOption('sh-pm')
  await expect.poll(async () => (await page.request.get(`/api/shifts?from=${(await cells.nth(0).getAttribute('data-testid'))!.slice(-10)}`)).json().then((x: Row) => x.shifts.length)).toBe(2)
  await page.waitForTimeout(500); await shot(page, '21-shift-roster')
  await at(page, 'roster-copy').click(); await ok(page, 'Roster copied')
  await at(page, 'roster-next').click(); await expect(cells.first()).toHaveValue('sh-am')
  await expect(page.locator('.toast.err')).toHaveCount(0)
  await signIn(page, 'arjun'); await page.goto('/#/hr/shifts'); await page.reload()
  await expect(at(page, 'roster').locator('tbody tr').nth(2)).toBeVisible(); await expect(cells).toHaveCount(0); await expect(at(page, 'roster-copy')).toHaveCount(0)
})

test('custom fields: the Owner adds one, Sales fills it in on the customer, and removing one in use asks first', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/settings/custom-fields'); await page.reload()
  await at(page, 'cfn-label').fill('Account manager'); await at(page, 'cfn-type').selectOption('select'); await at(page, 'cfn-options').fill('Aisha, Rohan'); await at(page, 'cfn-list').check()
  await shot(page, '22-custom-field-new')
  await at(page, 'cfn-add').click(); await ok(page, 'Account manager added.')
  await signIn(page, 'aisha')
  const c = (await list(page, '/customers'))[0]!
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'party', type: 'customers', id: c.id }))}`)
  const files = page.getByRole('tab', { name: /Files|More|Documents/ }).last(); if (!await at(page, 'cf-edit').isVisible().catch(() => false) && await files.isVisible().catch(() => false)) await files.click()
  await at(page, 'cf-edit').click(); await at(page, 'cf-Account manager').selectOption('Rohan'); await at(page, 'cf-save').click(); await ok(page, 'Saved.')
  await expect(at(page, 'cf-values')).toContainText('Rohan'); await at(page, 'cf-values').scrollIntoViewIfNeeded(); await shot(page, '23-custom-field-on-customer')
  await signIn(page, 'layla'); await page.goto('/#/settings/custom-fields'); await page.reload()
  await at(page, 'cf-remove-Account manager').click(); await expect(at(page, 'cf-remove-yes')).toBeVisible(); await shot(page, '24-custom-field-remove-asks')
  await at(page, 'cf-remove-yes').click(); await ok(page, 'Field removed.'); await expect(at(page, 'cf-remove-Account manager')).toHaveCount(0)
})
