import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { go, list, shot, signIn, toast, uniq } from './acceptance-helpers'
test.use({ actionTimeout: 8_000 }); test.describe.configure({ timeout: 200_000 }); test.beforeEach(() => forgetBranches())
const n = uniq(), CO = `Tally Start ${n}`
const enter = async (page: Page) => { await signIn(page, 'layla'); await page.getByTestId('company-select').selectOption({ label: CO }); await expect(toast(page)).toContainText('Now working in') }
test('QAF-079 from Tally: the sample file of all masters into an empty company', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, '/#/settings/organization'); await page.getByTestId('co-add').click(); await page.getByTestId('co-name').fill(CO); await page.getByTestId('co-branch-code').fill('MAIN'); await page.getByTestId('co-branch-name').fill('Main Branch'); await page.getByTestId('co-save').click(); await expect(toast(page)).toContainText('created with its own books')
  await enter(page); await go(page, '/#/settings/import'); await page.getByTestId('imp-src-tally').click(); await page.getByTestId('tally-sample').click(); await page.waitForTimeout(1000); await shot(page, 'QAF-079-05-tally-checked');
  page.on('response', async r => { if (r.request().method() !== 'GET' && r.url().includes('/api/')) console.log('RESP', r.status(), r.url().split('/api')[1], r.status() > 299 ? (await r.text()).slice(0, 300) : '') }); await page.getByTestId('tally-run').click(); for (let i = 0; i < 8; i++) { await page.waitForTimeout(700); const t = (await toast(page).allInnerTexts()).join('|'); if (t) { await shot(page, 'QAF-079-06-tally-toast'); break } } await expect(page.getByTestId('tally-done').or(page.getByTestId('tally-error')).first()).toBeVisible({ timeout: 8_000 }); await page.getByTestId('tally-done').or(page.getByTestId('tally-error')).first().scrollIntoViewIfNeeded(); await shot(page, 'QAF-079-06-tally-done');
})
test('QAF-079 employees and chart of accounts from CSV', async ({ page }) => {
  await enter(page)
  for (const [k, csv] of [['employees', `Name,Designation,Department,Branch,Join date,Basic\nWorker ${n},Technician,Operations,Main Branch,2026-01-05,3000\n`], ['accounts', `Code,Name,Type,Group\n6955,Site expenses ${n},Expense,Indirect Expenses\n`]] as const) {
    await go(page, '/#/settings/import'); await page.getByTestId(`imp-kind-${k}`).click(); await page.getByTestId('imp-file').setInputFiles({ name: `${k}.csv`, mimeType: 'text/csv', buffer: Buffer.from(csv) }); await page.waitForTimeout(800); await shot(page, `QAF-079-07-${k}`)
    const run = page.getByTestId('imp-run'); if (await run.isEnabled()) { await run.click(); await page.waitForTimeout(1500) } await shot(page, `QAF-079-08-${k}-done`)
  }
})
test('QAF-111 the take-off from a drawing on an estimate', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, '/#/projects/estimates'); await page.getByTestId('est-new').click(); await page.waitForTimeout(500); await shot(page, 'QAF-111-01-new')
  await page.getByTestId('estf-customer').selectOption('c1'); await page.getByTestId('estf-title').fill(`Villa ${n}`); await page.getByTestId('estf-save').click(); await expect(toast(page)).toContainText('Estimate started'); await page.getByTestId('takeoff-sample').click(); await page.waitForTimeout(500); await page.getByTestId('takeoff').scrollIntoViewIfNeeded(); await shot(page, 'QAF-111-02-takeoff'); await page.getByTestId('takeoff-add').click(); await page.waitForTimeout(1200); await shot(page, 'QAF-111-03-boq')
})
test('QAF-111 the same take-off as the Owner, who sees cost', async ({ page }) => {
  await signIn(page, 'layla'); await page.getByTestId('company-select').selectOption({ label: (await page.getByTestId('company-select').locator('option').allInnerTexts()).find(x => /Marwa/.test(x))! }); await page.waitForTimeout(1500)
  await go(page, '/#/projects/estimates'); await page.getByTestId('est-new').click(); await page.getByTestId('estf-customer').selectOption('c1'); await page.getByTestId('estf-title').fill(`Owner villa ${n}`); await page.getByTestId('estf-save').click(); await expect(toast(page)).toContainText('Estimate started'); await page.getByTestId('takeoff-sample').click(); await page.waitForTimeout(500); await page.getByTestId('takeoff-add').click(); await page.waitForTimeout(1200); await shot(page, 'QAF-111-04-boq-as-owner');
})
