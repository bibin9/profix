import { test, expect, type Page } from '@playwright/test'
import { get, post, ready, signIn, today, uniq } from './acceptance-helpers'

/* 29 Dec, combined check of the day's changes: what the screens showed wrong, by the role that opens them. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ mode: 'serial', timeout: 120_000 })
const n = uniq(), PHONE = { width: 390, height: 844 }, PW = 'Profix-e2e-2026', cust = `Combined Check Trading ${n}`
const at = async (page: Page, hash: string) => { await page.goto(`/#/${hash}`); await page.reload(); await ready(page) }
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
let dxb = '', shj = '', full = ''

test('Cancelled Invoices names who credited an invoice in full, and on a phone each card says whom, how much and how', async ({ page }) => {
  await signIn(page, 'layla')
  const c = (await post(page, '/customers', { name: cust, phone: '+971501112299', city: 'Dubai', creditDays: 30, creditLimit: '500000' })).id
  await post(page, '/items', { brand: 'Generic', sku: `CHK-${n}`, name: 'Site survey', uom: 'PCS', kind: 'service', salePrice: '100' })
  const sale = (wh: string) => post(page, '/sales-invoices', { customerId: c, wh, date: today(), lines: [{ sku: `CHK-${n}`, qty: 1, unitPrice: '100' }] })
  for (const wh of ['WH-DXB-MAIN', 'WH-SHJ']) { const v = await sale(wh); await post(page, `/chain-delete/sales_invoice/${v.id}`, { ids: [v.id], reason: 'Entered twice', password: PW }); if (wh === 'WH-SHJ') shj = v.docNo; else dxb = v.docNo }
  const v = await sale('WH-DXB-MAIN'); full = v.docNo
  await post(page, `/sales-invoices/${v.id}/credit-note`, { reason: 'Cancelled by the customer', lines: [{ lineNo: 1, qty: 1, returnQty: 0 }] })
  await at(page, 'finance/cancelled-invoices')
  const row = (no: string) => page.getByTestId('ci-table').locator('tbody tr', { hasText: no })
  await expect(row(full)).toContainText('Credited in full'); await expect(row(full)).toContainText('Layla'); await expect(row(dxb)).toBeVisible(); await expect(row(shj)).toBeVisible()
  await page.setViewportSize(PHONE)
  await expect(row(full).locator('[data-card="party"]')).toHaveText(cust); await expect(row(full).locator('[data-card="amount"]')).toContainText('105.00'); await expect(row(full).locator('[data-card="status"]')).toBeVisible(); await fits(page)
  await at(page, 'finance/vat-transactions'); await expect(page.getByTestId('vt-table').locator('[data-card="amount"]').first()).toBeVisible()
  await page.getByTestId('vt-tab-all').click(); await expect(page.getByTestId('vt-table').locator('tbody tr', { hasText: full }).first().locator('[data-card="party"]')).toHaveText(cust); await fits(page)
})

test('the registers by line have a cost centre column; departments and the new salesman form fit a phone', async ({ page }) => {
  await signIn(page, 'layla')
  await at(page, 'sales/register/sales_invoice'); await page.getByText('By line', { exact: true }).first().click()
  await expect(page.getByTestId('reg-lines').locator('thead')).toContainText('Cost centre')
  expect((await get(page, '/deleted-documents?of=invoices')).rows.length).toBeGreaterThan(1)
  await page.setViewportSize(PHONE)
  await at(page, 'hr/departments'); await expect(page.getByTestId('dept-list').locator('tbody tr').first()).toBeVisible()
  expect(await page.getByTestId('dept-list').evaluate(e => [...e.querySelectorAll('tbody td')].filter(d => d.getBoundingClientRect().right > innerWidth).length)).toBe(0)
  await at(page, 'sales/salesmen'); await page.getByRole('button', { name: /New salesman/ }).first().click()
  const dot = (await page.getByTestId('sm-who-person').boundingBox())!, box = (await page.locator('.check-row', { has: page.getByTestId('sm-who-person') }).boundingBox())!
  expect(Math.abs(dot.y + dot.height / 2 - (box.y + box.height / 2)), 'the dot is in the middle of its row').toBeLessThan(2)
})

test('+ New branch on the New employee popup opens over it, takes the keyboard, and comes back with everything typed', async ({ page }) => {
  await signIn(page, 'layla')
  for (const size of [{ width: 1440, height: 900 }, PHONE]) {
    await page.setViewportSize(size); await at(page, 'hr/employees')
    await page.getByRole('button', { name: /New employee/ }).first().click()
    const pop = page.getByTestId('emp-pop'), code = `B${size.width}${n}`.slice(0, 10), named = `Branch ${size.width} ${n}`
    await pop.locator('input').first().fill('Kept Name')
    const open = async () => { await pop.getByTestId('emp-branch').selectOption({ label: '+ New branch…' }); await expect(page.getByTestId('br-code')).toBeFocused() }
    await open(); await page.keyboard.press('Escape')
    await expect(page.getByTestId('br-code')).toHaveCount(0); await expect(pop).toBeVisible()
    await open(); await page.keyboard.type(code); await page.waitForTimeout(100); await page.keyboard.press('Escape')
    await page.getByTestId('discard-keep').click()
    const q = page.getByRole('dialog', { name: 'New branch' }), f = q.locator('.drawer-body input:not([type=checkbox])')
    await expect(f.nth(0)).toHaveValue(code); await f.nth(1).fill(named); await f.nth(2).fill('Ajman')
    await q.getByRole('button', { name: 'Create branch' }).click(); await expect(q).toHaveCount(0)
    await expect(pop.locator('input').first()).toHaveValue('Kept Name')
    await expect(pop.getByTestId('emp-branch').locator('option:checked')).toHaveText(named)
    await pop.getByRole('button', { name: 'Cancel' }).first().click()
  }
})
