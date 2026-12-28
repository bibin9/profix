import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { go, post, shot, signIn } from './acceptance-helpers'

/* Client, 28 Dec ("have you checked all the entry and popup screens are on wide screen?"): every popup opens at one of the sizes in
   styles.css (500 question, 720 small form, 980 table, nearly the whole window for a large record) and every document at the full
   window width. No box is squeezed, nothing runs off the side, and what was typed under a popup stays. */
test.describe.configure({ timeout: 120_000 })
test.use({ actionTimeout: 8_000 })
test.beforeEach(() => forgetBranches())
const PHONE = { width: 390, height: 844 }, DESK = { width: 1440, height: 900 }
const SMALL = 720, LARGE = 1360, FULL = 1440

const top = (page: Page) => page.locator('.modal:visible, .drawer:visible').last()
/** Picks the "+ New …" entry of the open form's dropdown that has it. */
const plus = async (page: Page, words: string) => {
  const sel = top(page).locator('select').filter({ has: page.locator('option', { hasText: words }) }).first()
  await sel.selectOption(await sel.locator('option', { hasText: words }).first().getAttribute('value') ?? '')
}
const press = (page: Page, name: string | RegExp) => page.locator('#main').getByRole('button', { name }).first().click()

const fits = async (page: Page, what: string, width: number) => {
  const box = top(page); await expect(box).toBeVisible()
  const m = await box.evaluate(e => {
    const body = e.querySelector('.drawer-body') ?? e, b = e.getBoundingClientRect()
    const f = [...body.querySelectorAll<HTMLElement>('.field input:not([type=checkbox]):not([type=radio]):not([type=file]), .field select')].filter(x => x.getClientRects().length).map(x => x.getBoundingClientRect())
    return { w: Math.round(b.width), right: b.right, left: b.left, side: body.scrollWidth - body.clientWidth, min: Math.min(...f.map(r => r.width)), off: f.filter(r => r.right > b.right || r.left < b.left).length }
  })
  if (width) expect(m.w, `${what}: width`).toBe(width)
  expect(m.left, `${what}: starts on the screen`).toBeGreaterThanOrEqual(0)
  expect(m.right, `${what}: ends on the screen`).toBeLessThanOrEqual(page.viewportSize()!.width)
  expect(m.side, `${what}: scrolls sideways`).toBeLessThanOrEqual(1)
  expect(m.off, `${what}: boxes over the edge`).toBe(0)
  expect(m.min, `${what}: narrowest box`).toBeGreaterThanOrEqual(220)
}

const CASES: [name: string, path: string, open: (p: Page) => Promise<void>, width: number, who?: string][] = [
  ['new item', '/#/inventory/items', p => press(p, 'New item'), FULL],
  ['new unit', '/#/inventory/items', async p => { await press(p, 'New item'); await plus(p, '+ New unit') }, SMALL],
  ['new customer', '/#/sales/customers', p => press(p, 'New customer'), FULL],
  ['new salesman', '/#/sales/invoices', async p => { await press(p, 'New invoice'); await plus(p, '+ New salesman') }, SMALL],
  ['new warehouse', '/#/sales/invoices', async p => { await press(p, 'New invoice'); await plus(p, '+ New warehouse') }, SMALL],
  ['new bank account', '/#/finance/receipts', async p => { await press(p, /New (customer )?receipt/); await plus(p, '+ New bank account') }, SMALL, 'arjun'],
  ['new currency', '/#/finance/currencies', p => press(p, 'New currency'), SMALL, 'arjun'],
  ['new price list', '/#/sales/price-lists', p => press(p, 'New price list'), SMALL],
  ['add a delegate', '/#/reports/approvals', p => press(p, /Add delegate/), SMALL],
  ['new assignment rule', '/#/crm/lead-rules', p => press(p, 'Add a rule'), SMALL],
  ['new employee over leave', '/#/hr/leave', async p => { await p.getByTestId('lv-new').click(); await p.getByTestId('lv-emp').selectOption('__new_employee') }, LARGE, 'mariam'],
]
for (const [name, path, open, width, who = 'layla'] of CASES) test(`${name} is not squeezed on a desktop or a phone`, async ({ page: first, context }) => {
  await signIn(first, who)
  for (const [size, box] of [['desktop', DESK], ['phone', PHONE]] as const) {
    // a page of its own for each size: a half-filled form asks before it is left
    const page = size === 'desktop' ? first : await context.newPage()
    await page.setViewportSize(DESK); await go(page, path); await open(page)
    await page.setViewportSize(box)
    await fits(page, `${name} ${size}`, size === 'desktop' ? width : 0)
    await shot(page, `popup-size-${name.replace(/ /g, '-')}-${size}`)
  }
})

test('New employee over a leave request: Escape closes only the popup and the typed note stays', async ({ page }) => {
  await signIn(page, 'mariam'); await go(page, '/#/hr/leave'); await page.getByTestId('lv-new').click()
  const note = page.getByTestId('lv-note')
  await note.fill('Family visit'); await page.getByTestId('lv-emp').selectOption('__new_employee')
  await expect(page.getByTestId('lv-new-emp')).toBeVisible(); await expect(page.getByTestId('emp-name')).toBeFocused()
  await page.getByTestId('emp-name').press('Escape')
  await expect(page.getByTestId('lv-new-emp')).toHaveCount(0); await expect(note).toHaveValue('Family visit')
})

for (const [name, path, open] of [['receipt', '/#/procurement/receipts', 'New goods receipt'], ['return', '/#/sales/returns', 'New sales return']] as const) test(`${name}: on a phone the documents to choose from show whole`, async ({ page }) => {
  await page.setViewportSize(PHONE); await signIn(page, 'layla')
  if (name === 'receipt') { const po = await post(page, '/purchase-orders', { supplierId: 's1', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 5, unitPrice: 20 }] }); await post(page, `/purchase-orders/${po.id}/confirm`) }
  else await post(page, '/sales-invoices', { customerId: 'c5', wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: 'LED-12', qty: 1, unitPrice: '40' }] })
  await go(page, path); await press(page, open); await expect(page.getByTestId('pick-list')).toHaveCount(0); await page.getByTestId('pick-party').selectOption(name === 'receipt' ? 's1' : 'c5')
  const list = page.getByTestId('pick-list'); await expect(list).toBeVisible()
  expect(await list.evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
  expect(await list.locator('td').evaluateAll(c => c.filter(x => x.getBoundingClientRect().right > innerWidth).length)).toBe(0)
  await shot(page, `pick-list-${name}-phone`)
})
