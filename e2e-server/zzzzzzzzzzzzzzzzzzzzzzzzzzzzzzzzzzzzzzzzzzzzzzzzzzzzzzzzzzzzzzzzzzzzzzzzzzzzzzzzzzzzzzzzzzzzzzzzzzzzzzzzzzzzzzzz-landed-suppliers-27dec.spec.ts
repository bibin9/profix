import { test, expect, type Page } from '@playwright/test'
import { completeTax } from './party-helpers'

/* Client, 27 Dec: "landed cost: if I have multiple suppliers for each line item, how can I? Also if I want to add a new category
   from the same screen?" On Add landed cost each charge names its own supplier and invoice, the ones at the top fill them all, and
   the Charge list has "+ New charge type". One voucher and one bill for each supplier invoice. By role and branch: Owner,
   Warehouse (Sharjah), Finance, Sales. Screenshots go to SHOTS_DIR when it is set. */
test.use({ viewport: { width: 1440, height: 1000 } })
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (!SHOTS) return; await page.locator('.toast').first().waitFor({ state: 'hidden', timeout: 9000 }).catch(() => {}); await page.waitForTimeout(250); await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const ready = (page: Page) => expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await ready(page)
  await page.evaluate(() => localStorage.removeItem('profix.e2e.submitDrafts')) // Save keeps a draft here, as people see it
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const get = async <T = Row>(page: Page, path: string) => (await (await page.request.get(`/api${path}`)).json()) as T
const post = async (page: Page, path: string, data: object = {}) => { const r = await page.request.post(`/api${path}`, { data }); expect(r.status(), `${path} ${await r.text()}`).toBe(200); return r.json() as Promise<Row> }
const tag = `${Date.now() % 1000000}`
/** Goods received with no landed costs yet, by the owner. */
const received = async (page: Page, wh: string) => {
  const o = await post(page, '/purchase-orders', { supplierId: 's3', wh, lines: [{ sku: 'MCB-32', qty: 10, unitPrice: '30' }, { sku: 'LED-12', qty: 20, unitPrice: '10' }] })
  await post(page, `/purchase-orders/${o.id}/confirm`)
  return (await post(page, `/purchase-orders/${o.id}/receive`)).receipt as { id: string; docNo: string }
}
const openForm = async (page: Page, grn: string) => {
  await page.goto('/#/procurement/landed-costs'); await page.reload(); await ready(page)
  await page.getByTestId('lcv-new').click()
  await page.getByTestId('lcv-receipt').selectOption(grn)
  await expect(page.getByTestId('lcv-label-0').locator('option')).not.toHaveCount(1) // the charge types are read
}
const submit = async (page: Page) => { await page.getByTestId('pdraft-submit').click(); await expect(page.getByTestId('pdraft-view')).toHaveCount(0); await expect(page.locator('.toast').last()).toContainText('posted from draft') }
/** Nothing of the form is wider than the screen, and no two boxes of a charge lie over each other. */
const tidy = async (page: Page) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  expect(await page.getByTestId('lcv-charges').evaluate(t => {
    const out: string[] = []
    for (const row of t.querySelectorAll('tbody tr')) {
      const bs = [...row.querySelectorAll('select, input, button')].map(e => ({ id: e.getAttribute('data-testid') ?? e.tagName, r: e.getBoundingClientRect() })).filter(b => b.r.width > 0)
      for (const a of bs) { if (a.r.left < 0 || a.r.right > innerWidth + 0.5) out.push(`${a.id} off the screen`)
        for (const b of bs) if (a !== b && a.r.left < b.r.right - 1 && b.r.left < a.r.right - 1 && a.r.top < b.r.bottom - 1 && b.r.top < a.r.bottom - 1) out.push(`${a.id} over ${b.id}`) }
    }
    return out
  })).toEqual([])
}

/** The cells of a kept draft's charges whose text is cut off. */
const kept = (page: Page) => page.getByTestId('pdraft-landed').locator('tbody td').evaluateAll(ts => ts.filter(t => t.scrollWidth > t.clientWidth + 1).map(t => t.textContent))

test('Owner: freight, duty and a new charge type, each from its own supplier; one of them new; draft, edit, Submit', async ({ page }) => {
  await signIn(page, 'layla')
  const g = await received(page, 'WH-DXB-MAIN')
  await openForm(page, g.docNo)
  await expect(page.getByTestId('lcv-save')).toBeDisabled()
  await expect(page.getByTestId('lcv-note')).toContainText('at least one charge')
  await page.getByTestId('lcv-amt-0').fill('60')
  await expect(page.getByTestId('lcv-note')).toContainText('Choose the supplier')
  await page.getByTestId('lcv-supplier-0').selectOption('s1'); await page.getByTestId('lcv-inv-0').fill(`FRT-${tag}`)
  await page.getByTestId('lcv-supplier-1').selectOption('s2'); await page.getByTestId('lcv-inv-1').fill(`CUS-${tag}`); await page.getByTestId('lcv-amt-1').fill('40')
  await shot(page, '01-owner-supplier-for-each-charge')
  // + New charge type, in a popup over the form, with every field of the master
  await page.getByTestId('lcv-add').click()
  await page.getByTestId('lcv-amt-3').fill('25')
  await page.getByTestId('lcv-label-3').selectOption('__new')
  const form = page.getByTestId('lct-form')
  await expect(form.getByTestId('lct-account')).toBeVisible(); await expect(form.getByTestId('lct-vat')).toBeVisible()
  await form.getByTestId('lct-name').fill(`Port storage ${tag}`)
  await form.getByTestId('lct-vat').check()
  await shot(page, '02-owner-new-charge-type-popup')
  await form.getByTestId('lct-save').click()
  await expect(form).toHaveCount(0)
  await expect(page.getByTestId('lcv-label-3')).toHaveValue(`Port storage ${tag}`)
  await expect(page.getByTestId('lcv-vat-3')).toBeChecked()
  for (const [id, v] of [['lcv-amt-0', '60'], ['lcv-inv-0', `FRT-${tag}`], ['lcv-amt-1', '40'], ['lcv-supplier-1', 's2'], ['lcv-amt-3', '25'], ['lcv-receipt', g.docNo]]) await expect(page.getByTestId(id!)).toHaveValue(v!)
  // + New supplier on the charge itself
  await page.getByTestId('lcv-supplier-3').selectOption('__new__')
  const pop = page.locator('.drawer').last()
  await pop.getByTestId('party-name').fill(`Khalifa Port Storage ${tag}`)
  await completeTax(pop)
  const phone = pop.getByTestId('party-phone'); if (await phone.count() && !(await phone.inputValue())) await phone.fill('+971 4 555 0177')
  await shot(page, '03-owner-new-supplier-popup')
  await pop.getByTestId('party-save').click()
  await expect(page.getByTestId('lcv-supplier-3').locator('option:checked')).toHaveText(`Khalifa Port Storage ${tag}`)
  await expect(page.getByTestId('lcv-amt-0')).toHaveValue('60')
  await page.getByTestId('lcv-inv-3').fill(`KPS-${tag}`)
  await expect(page.getByTestId('lcv-save')).toContainText('125.00')
  await tidy(page)
  await shot(page, '04-owner-three-suppliers-ready')
  await page.getByTestId('lcv-save').click()
  const charges = page.getByTestId('pdraft-landed')
  for (const t of [`FRT-${tag}`, `CUS-${tag}`, `Khalifa Port Storage ${tag}`]) await expect(charges).toContainText(t)
  await expect(page.getByTestId('pdraft-lines')).toHaveCount(0)
  await shot(page, '05-owner-draft')
  expect((await get<Row[]>(page, '/landed-costs')).filter(v => v.receiptId === g.id)).toHaveLength(0)
  // Edit opens it as typed
  await page.getByTestId('pdraft-edit').click()
  await expect(page.getByTestId('lcv-supplier-1')).toHaveValue('s2'); await expect(page.getByTestId('lcv-label-3')).toHaveValue(`Port storage ${tag}`)
  await page.getByTestId('lcv-amt-1').fill('50')
  await page.getByTestId('lcv-save').click()
  await submit(page)
  const vs = (await get<Row[]>(page, '/landed-costs')).filter(v => v.receiptId === g.id)
  expect(vs.map(v => [v.supplierInvoiceNo, v.total]).sort()).toEqual([[`CUS-${tag}`, '50.00'], [`FRT-${tag}`, '60.00'], [`KPS-${tag}`, '25.00']])
  const bills = await get<Row[]>(page, '/purchase-bills')
  // the freight supplier is overseas: its VAT is reverse charge, not owed to it
  expect(vs.map(v => bills.find(b => b.id === v.chargeBillId)!).map(b => [b.supplierInvoiceNo, b.total]).sort()).toEqual([[`CUS-${tag}`, '50.00'], [`FRT-${tag}`, '60.00'], [`KPS-${tag}`, '26.25']])
  // the voucher names the others, and the new unit cost counts them all: MCB-32 takes 300 of 500 of the 135 = 81, over 10
  await expect(page.getByTestId('lcv-others')).toContainText(`Khalifa Port Storage ${tag}`)
  await expect(page.getByTestId('lcv-new-cost-MCB-32')).toContainText('38.1')
  await shot(page, '06-owner-voucher-posted')
  await page.getByTestId('lcv-others').getByRole('button').first().click()
  await expect(page.getByTestId('lcv-new-cost-MCB-32')).toContainText('38.1')
  // done once: the receipt is not offered again
  await page.goto('/#/procurement/landed-costs'); await page.reload(); await ready(page)
  await shot(page, '07-owner-list')
  await page.getByTestId('lcv-new').click()
  await expect(page.getByTestId('lcv-receipt').locator(`option[value="${g.docNo}"]`)).toHaveCount(0)
})

test('Warehouse, Sharjah, on a phone: one supplier at the top fills every charge, one is changed; no + New charge type for them', async ({ page }) => {
  await signIn(page, 'layla')
  const g = await received(page, 'WH-SHJ')
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'yousuf')
  await openForm(page, g.docNo)
  await expect(page.getByTestId('lcv-label-0').locator('option[value="__new"]')).toHaveCount(0)
  await page.getByTestId('lcv-ref').fill(`ONE-${tag}`)
  await page.getByTestId('lcv-supplier').selectOption('s1')
  for (const i of [0, 1, 2]) { await expect(page.getByTestId(`lcv-supplier-${i}`)).toHaveValue('s1'); await expect(page.getByTestId(`lcv-inv-${i}`)).toHaveValue(`ONE-${tag}`) }
  // another supplier on one charge: the first supplier's invoice number does not stay on it
  await page.getByTestId('lcv-supplier-1').selectOption('s2')
  await expect(page.getByTestId('lcv-inv-1')).toHaveValue('')
  await page.getByTestId('lcv-amt-0').fill('100.55'); await page.getByTestId('lcv-amt-1').fill('45')
  await expect(page.getByTestId('lcv-note')).toContainText('invoice number'); await expect(page.getByTestId('lcv-save')).toBeDisabled()
  await page.getByTestId('lcv-inv-1').fill(`DUTY-${tag}`)
  // changed at the top afterwards: the charge with its own supplier keeps it
  await page.getByTestId('lcv-supplier').selectOption('s4')
  await expect(page.getByTestId('lcv-supplier-0')).toHaveValue('s4'); await expect(page.getByTestId('lcv-supplier-1')).toHaveValue('s2'); await expect(page.getByTestId('lcv-inv-1')).toHaveValue(`DUTY-${tag}`)
  await tidy(page)
  await shot(page, '08-warehouse-phone-top')
  await page.getByTestId('lcv-label-1').evaluate(e => e.scrollIntoView({ block: 'start' }))
  await shot(page, '09-warehouse-phone-charges')
  await page.getByTestId('lcv-remove-2').click(); await expect(page.getByTestId('lcv-row-2')).toHaveCount(0)
  await page.getByTestId('lcv-save').click()
  await expect(page.getByTestId('pdraft-landed')).toContainText(`DUTY-${tag}`)
  expect(await kept(page)).toEqual([])
  await shot(page, '10-warehouse-phone-draft')
  await submit(page)
  await expect(page.getByTestId('lcv-others')).toBeVisible()
  await expect(page.getByTestId('lcv-open-bill')).toHaveCount(0) // the warehouse does not see bills
  await shot(page, '11-warehouse-phone-voucher')
  // Finance: a bill for each supplier; the button to add is for the receiving side
  await page.setViewportSize({ width: 1440, height: 1000 })
  await signIn(page, 'arjun')
  const bills = await get<Row[]>(page, '/purchase-bills')
  expect(bills.filter(b => [`ONE-${tag}`, `DUTY-${tag}`].includes(b.supplierInvoiceNo)).map(b => [b.supplierId, b.total]).sort()).toEqual([['s2', '45.00'], ['s4', '105.58']])
  await page.goto('/#/procurement/landed-costs'); await page.reload(); await ready(page)
  await expect(page.getByTestId('lcv-new')).toHaveCount(0)
  await page.goto('/#/finance/payables'); await page.reload(); await ready(page)
  await shot(page, '12-finance-payables')
  await signIn(page, 'aisha')
  expect((await page.request.post('/api/landed-costs', { data: { receiptId: g.id, charges: [] } })).status()).toBe(403)
})

test('a type owed on an account needs no supplier; a draft kept before this change opens with its supplier on every charge', async ({ page }) => {
  await signIn(page, 'layla')
  const g = await received(page, 'WH-SHJ'), code = String(2700 + (Number(tag) % 90))
  await post(page, '/accounts', { code, name: `Duty payable ${tag}`, type: 'Liability' })
  await post(page, '/landed-charge-types', { name: `Agent duty ${tag}`, payableAccount: code })
  await openForm(page, g.docNo)
  await page.getByTestId('lcv-supplier').selectOption('s1'); await page.getByTestId('lcv-ref').fill(`MIX-${tag}`)
  await page.getByTestId('lcv-amt-0').fill('30')
  await page.getByTestId('lcv-label-1').selectOption(`Agent duty ${tag}`)
  await expect(page.getByTestId('lcv-owed-1')).toContainText(code); await expect(page.getByTestId('lcv-supplier-1')).toHaveCount(0); await expect(page.getByTestId('lcv-inv-1')).toHaveValue('')
  await page.getByTestId('lcv-amt-1').fill('15')
  await shot(page, '13-owner-charge-owed-on-account')
  await page.getByTestId('lcv-save').click(); await submit(page)
  const vs = (await get<Row[]>(page, '/landed-costs')).filter(v => v.receiptId === g.id)
  expect(vs.map(v => [v.supplierId, v.payableAccount, v.total]).sort()).toEqual([['s1', null, '30.00'], [null, code, '15.00']].sort())
  // the old shape of a draft
  const g2 = await received(page, 'WH-SHJ'), charges = [{ label: 'Freight', amount: 70, vat: true }, { label: 'Crane hire', amount: 5, vat: false }, { label: 'Clearing and handling', amount: 0, vat: true }]
  const d = (await post(page, '/posting-drafts', { docType: 'landed_cost', path: '/landed-costs', payload: { receiptId: g2.id, supplierId: 's1', supplierInvoiceNo: `OLD-${tag}`, allocateBy: 'qty', charges }, form: { rno: g2.docNo, sup: 's1', ref: `OLD-${tag}`, method: 'qty', charges }, summary: { party: 'x', amount: 75, text: '' } })).draft
  await page.goto('/#/procurement/landed-costs'); await page.reload(); await ready(page)
  await page.getByRole('button', { name: /^Draft/ }).or(page.getByRole('tab', { name: /^Draft/ })).first().click()
  await page.getByTestId(`pdraft-row-${d.draftNo}`).click()
  await expect(page.getByTestId('pdraft-lines')).toContainText('Crane hire')
  await page.getByTestId('pdraft-edit').click()
  await expect(page.getByTestId('lcv-supplier-1')).toHaveValue('s1'); await expect(page.getByTestId('lcv-inv-1')).toHaveValue(`OLD-${tag}`)
  await expect(page.getByTestId('lcv-label-1').locator('option:checked')).toHaveText('Crane hire') // typed by hand then: kept
  await expect(page.getByTestId('lcv-method')).toHaveValue('qty')
  await page.getByTestId('lcv-save').click(); await submit(page)
  const v = (await get<Row[]>(page, '/landed-costs')).filter(x => x.receiptId === g2.id)
  expect(v).toHaveLength(1); expect([v[0]!.total, v[0]!.charges.map((c: Row) => c.label)]).toEqual(['75.00', ['Freight', 'Crane hire']])
})

for (const [look, prefs] of [['arabic', { lang: 'ar' }], ['dark', { dark: true }], ['classic', { look: 'classic', dark: false }]] as const) test(`the form reads well in ${look}, on a computer and a phone`, async ({ page }) => {
  await signIn(page, 'layla')
  const g = await received(page, 'WH-DXB-MAIN')
  await page.evaluate(p => localStorage.setItem('qanat.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('qanat.prefs') || '{}'), ...p })), prefs)
  await openForm(page, g.docNo)
  // the look really is on, or the pictures prove nothing
  const root = page.locator('html')
  if (look === 'arabic') await expect(root).toHaveAttribute('dir', 'rtl')
  if (look === 'dark') await expect(root).toHaveClass(/(^| )dark( |$)/)
  if (look === 'classic') await expect(root).toHaveAttribute('data-theme', 'classic')
  await page.getByTestId('lcv-supplier').selectOption('s1'); await page.getByTestId('lcv-ref').fill(`LOOK-${tag}`)
  await page.getByTestId('lcv-supplier-1').selectOption('s2'); await page.getByTestId('lcv-inv-1').fill(`LK2-${tag}`)
  await page.getByTestId('lcv-amt-0').fill('1234567.89'); await page.getByTestId('lcv-amt-1').fill('45')
  expect((await page.getByTestId('lcv-amt-0').boundingBox())!.width).toBeGreaterThan(115) // room for an amount in the millions
  await tidy(page); await shot(page, `14-${look}-desktop`)
  await page.setViewportSize({ width: 390, height: 844 })
  await tidy(page); await shot(page, `15-${look}-phone`)
})
