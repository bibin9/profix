import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { go, post, ready, shot, signIn } from './acceptance-helpers'

/* Client, 29 Dec: the list behind a report's figure is full screen with Back to report, and so is every other popup; nothing opens
   half size. Only a plain question ("Delete it?") stays small. */
test.describe.configure({ timeout: 180_000 })
test.use({ actionTimeout: 8_000 })
test.beforeEach(() => forgetBranches())
const PHONE = { width: 390, height: 844 }, DESK = { width: 1440, height: 900 }

const whole = async (page: Page, sel: string, what: string) => {
  const b = page.locator(sel).last(); await expect(b, what).toBeVisible()
  const v = page.viewportSize()!
  await expect.poll(async () => { const r = (await b.boundingBox())!; return [r.x, r.y, r.width, r.height].map(Math.round) }, { message: what }).toEqual([0, 0, v.width, v.height])
  const m = await b.evaluate(e => {
    // the popup itself, not the page's bars, is what shows at its corners
    const at = (x: number, y: number) => { const t = document.elementFromPoint(x, y); return !!t && (e.contains(t) || !!t.closest('.toast, .toasts')) }
    return { corners: [at(3, 3), at(innerWidth - 20, 3), at(3, innerHeight - 3), at(innerWidth - 20, innerHeight - 3)], side: e.scrollWidth - e.clientWidth, page: document.documentElement.scrollWidth - innerWidth,
      off: [...e.querySelectorAll<HTMLElement>('.modal-head > *, .drawer-head > *, .modal-actions .btn, .drawer-foot .btn, .field input:not([type=checkbox]):not([type=radio]):not([type=file]), .field select')].filter(x => x.getClientRects().length).filter(x => { const r = x.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth + 1 }).length }
  })
  expect(m, what).toEqual({ corners: [true, true, true, true], side: 0, page: 0, off: 0 })
}
const both = async (page: Page, sel: string, name: string) => {
  for (const [size, view] of [['desktop', DESK], ['phone', PHONE]] as const) { await page.setViewportSize(view); await whole(page, sel, `${name} ${size}`); await shot(page, `full-${name}-${size}`) }
  await page.setViewportSize(DESK)
}
const press = (page: Page, name: string | RegExp) => page.locator('#main').getByRole('button', { name }).first().click()

for (const who of ['layla', 'arjun', 'aisha']) test(`${who}: from a report's figure to its invoices, to one invoice, and back to the report as it was`, async ({ page }) => {
  await signIn(page, 'layla')
  for (const [wh, customerId] of [['WH-DXB-MAIN', 'c1'], ['WH-DXB-MAIN', 'c1'], ['WH-SHJ', 'c4']]) await post(page, '/sales-invoices', { customerId, wh, deliver: true, riskReason: 'Regular customer', lines: [{ sku: 'LED-12', qty: 1 }, { sku: 'SWT-1G', qty: 1 }] })
  await signIn(page, who); await go(page, '/#/reports/sales-reports')
  await page.locator('.sr-list label').filter({ hasText: /^\s*Customer Wise\s*$/ }).click()
  await expect(page.getByTestId('sr-table').locator('tbody tr').first()).toBeVisible()
  const before = await page.getByTestId('sr-table').innerText()
  await page.getByTestId('sr-total').click()
  await both(page, '[data-testid=drill-panel]', `report-list-${who}`)
  await expect(page.getByTestId('modal-back')).toHaveText('Back to report')
  await page.getByTestId('drill-table').locator('tbody tr').first().click()
  await expect(page.locator('.drawer-head').last()).toBeVisible(); await expect(page.getByTestId('drill-panel')).toBeHidden()
  await shot(page, `report-invoice-${who}`)
  await page.getByTestId('drawer-back').last().click()
  await expect(page.getByTestId('drill-panel')).toBeVisible()
  await page.getByTestId('modal-back').click()
  await expect(page.getByTestId('drill-panel')).toHaveCount(0)
  expect(await page.getByTestId('sr-table').innerText()).toBe(before)
  // the browser's own back closes the list and stays on the report
  await page.getByTestId('sr-total').click(); await expect(page.getByTestId('drill-panel')).toBeVisible()
  await page.goto('/'); await ready(page); const hash = (h: string) => page.evaluate(x => { location.hash = x }, h)
  await hash('#/reports/receivables'); await hash('#/reports/sales-reports')
  await page.getByTestId('sr-total').click(); await expect(page.getByTestId('drill-panel')).toBeVisible()
  await page.goBack(); await expect(page.getByTestId('drill-panel')).toHaveCount(0); await expect(page.getByTestId('sr-table')).toBeVisible()
  // left for another screen with the list open, it does not cover that screen
  await page.getByTestId('sr-total').click(); await expect(page.getByTestId('drill-panel')).toBeVisible()
  await hash('#/reports/receivables'); await expect(page.getByTestId('drill-panel')).toBeHidden(); await expect(page.getByTestId('sr-table')).toBeHidden()
})

const POPS: [name: string, who: string, path: string, open: (p: Page) => Promise<unknown>, sel?: string][] = [
  ['new-category', 'layla', '/#/inventory/categories', p => press(p, 'New category')],
  ['add-user', 'layla', '/#/settings/users', p => press(p, /Add user/)],
  ['new-price-list', 'layla', '/#/sales/price-lists', p => press(p, 'New price list')],
  ['new-dashboard', 'layla', '/#/reports/my-dashboards', p => press(p, /New dashboard/)],
  ['new-customer-price', 'layla', '/#/sales/price-lists', p => p.getByTestId('cp-new').click()],
  ['email-report', 'layla', '/#/reports/sales-reports', p => p.getByTestId('share-email').click()],
  ['whatsapp-report', 'layla', '/#/reports/sales-reports', p => p.getByTestId('share-whatsapp').click()],
  ['save-report-view', 'layla', '/#/reports/stock-status', p => press(p, /Save view/)],
  ['find-process', 'layla', '/#/sales/orders', p => p.keyboard.press('Control+Shift+KeyF').then(() => p.locator('.fp-btn').first().click()), '.fp'],
  ['find-items', 'layla', '/#/sales/invoices', async p => { await press(p, 'New invoice'); await p.getByTestId('line-find-items').first().click() }, '.ip-panel'],
  ['new-employee', 'mariam', '/#/hr/employees', p => p.getByTestId('emp-new').click(), '.emp-pop .drawer'],
  ['new-department', 'mariam', '/#/hr/departments', p => press(p, /New department/)],
  ['new-currency', 'arjun', '/#/finance/currencies', p => press(p, 'New currency')],
  ['commission-policy', 'layla', '/#/sales/commission-policies', p => press(p, /New policy/)],
  ['assignment-rule', 'layla', '/#/crm/lead-rules', p => press(p, 'Add a rule')],
]
for (const [name, who, path, open, sel = '.modal'] of POPS) test(`${name} takes the whole window`, async ({ page }) => {
  await signIn(page, who); await go(page, path); await open(page); await both(page, sel, name)
})

test('a "+ New" popup over a document is full screen, and Back returns to the document with what was typed', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, '/#/sales/orders'); await page.getByRole('button', { name: /New (sales )?order/ }).first().click()
  await page.getByTestId('so-customer').selectOption('c1')
  for (const words of ['+ New salesman', '+ New warehouse']) {
    const s = page.locator('.drawer').last().locator('select').filter({ has: page.locator('option', { hasText: words }) }).first()
    await s.selectOption(await s.locator('option', { hasText: words }).first().getAttribute('value') ?? '')
    await both(page, '.drawer-quick', words.slice(6).replace(' ', '-'))
    await page.locator('.drawer-quick').getByTestId('drawer-back').click(); await expect(page.locator('.drawer-quick')).toHaveCount(0)
    await expect(page.getByTestId('so-customer')).toHaveValue('c1')
  }
})

test('a plain question stays small, in the middle; Arabic, dark and Classic are full screen too', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, '/#/sales/orders'); await page.getByRole('button', { name: /New (sales )?order/ }).first().click()
  await page.getByTestId('so-customer').selectOption('c1'); await page.locator('.drawer input[type=number]:visible').first().pressSequentially('2')
  await page.getByTestId('drawer-close').click(); await expect(page.getByTestId('discard-note')).toBeVisible()
  expect((await page.locator('.modal').boundingBox())!.width).toBeLessThanOrEqual(500); await expect(page.getByTestId('modal-back')).toHaveCount(0); await shot(page, 'question-discard')
  await page.getByTestId('discard-yes').click()
  for (const [name, pref] of [['arabic', { lang: 'ar' }], ['dark', { lang: 'en', dark: true }], ['classic', { lang: 'en', dark: false, theme: 'classic' }]] as const) {
    await page.evaluate(x => localStorage.setItem('qanat.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('qanat.prefs') || '{}'), ...x })), pref)
    await go(page, '/#/reports/sales-reports'); await page.getByTestId('sr-total').click(); await both(page, '[data-testid=drill-panel]', `look-${name}`)
    if (name === 'arabic') await expect(page.getByTestId('modal-back')).toHaveText('العودة إلى التقرير')
  }
})
