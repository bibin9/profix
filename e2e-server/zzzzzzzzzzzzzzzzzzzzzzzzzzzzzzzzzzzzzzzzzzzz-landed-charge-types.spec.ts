import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Client, 21 Dec: "Landed cost Charge can be configurable and account mapping?" then "Ya that it". Each landed cost charge
   type may name the account it is owed on (Customs duty payable) and carry VAT by default; it is set on its master page,
   and picked on the goods receipt, with "+ New charge type" there. A charge of a type with an account needs no supplier
   and raises no bill: its voucher credits that account. Every check reads the server back. Screenshots go to SHOTS_DIR. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const toast = (page: Page) => page.locator('.toast').last()
const get = async <T,>(page: Page, path: string) => (await (await page.request.get(`/api${path}`)).json()) as T
const post = async (page: Page, path: string, data: object) => { const r = await page.request.post(`/api${path}`, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<Row> }
const tag = Date.now() % 100000
test.beforeEach(() => forgetBranches())

const order = async (page: Page) => {
  await signIn(page, 'arjun')
  const po = await post(page, '/purchase-orders', { supplierId: 's3', wh: 'WH-SHJ', lines: [{ sku: 'MCB-32', qty: 10, unitPrice: '30' }, { sku: 'LED-12', qty: 20, unitPrice: '10' }] })
  await post(page, `/purchase-orders/${po.id}/confirm`, {})
  return po as { id: string; docNo: string }
}
const openPo = async (page: Page, no: string) => {
  await page.goto('/#/procurement/orders'); await page.reload()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.getByText(no, { exact: true }).first().click()
  await expect(page.locator('.drawer').getByText(no).first()).toBeVisible()
}

test('Owner: a charge type owed on a new "Customs duty payable" account, made with + New account from the charge type popup', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/procurement/landed-charge-types')
  await expect(page.getByTestId('lct-list')).toContainText('Freight')
  await expect(page.getByTestId('lct-list')).toContainText("The supplier's bill")
  await shot(page, 'lct-01-master-list')
  await page.getByTestId('lct-new').click()
  await page.getByTestId('lct-name').fill(`Port duty ${tag}`)
  await page.getByTestId('lct-vat').check()
  await expect(page.getByTestId('lct-account').locator('option[value="__new__"]')).toHaveCount(1)
  await page.getByTestId('lct-account').selectOption('__new__')
  const pop = page.locator('.drawer').last()
  await expect(pop).toContainText('New ledger account')
  await pop.getByTestId('acc-name').fill(`Customs duty payable ${tag}`)
  await shot(page, 'lct-02-new-account-popup-over-charge-type')
  await pop.getByTestId('acc-save').click()
  await expect(page.locator('.drawer', { hasText: 'New ledger account' })).toHaveCount(0)
  await expect(page.getByTestId('lct-account')).toHaveValue(/^\d{3,8}$/)
  // back on the charge type, nothing typed lost, and the new account picked
  await expect(page.getByTestId('lct-name')).toHaveValue(`Port duty ${tag}`)
  await expect(page.getByTestId('lct-vat')).toBeChecked()
  const acc = await page.getByTestId('lct-account').inputValue()
  expect(acc).toMatch(/^\d{3,8}$/)
  await shot(page, 'lct-03-new-account-picked')
  await page.getByTestId('lct-save').click()
  await expect(page.getByTestId('lct-form')).toHaveCount(0)
  await expect(page.getByTestId('lct-list')).toContainText(`Port duty ${tag}`)
  await expect(page.getByTestId('lct-list')).toContainText(`Customs duty payable ${tag}`)
  await shot(page, 'lct-04-saved-in-list')
  const t = (await get<Row>(page, '/landed-charge-types')).rows.find((r: Row) => r.name === `Port duty ${tag}`)
  expect([t.payableAccount, t.vatDefault, t.active]).toEqual([acc, true, true])
  // search in the list finds it from the middle of its name
  await page.getByRole('textbox', { name: /Filter/ }).first().fill(`duty ${tag}`)
  await expect(page.getByTestId('lct-list')).toContainText(`Port duty ${tag}`)
  await expect(page.getByTestId('lct-list')).not.toContainText('Freight')
})

const dutyAccount = async (page: Page, n: number) => {
  await signIn(page, 'arjun')
  const code = String(2600 + ((tag + n * 7) % 300))
  await post(page, '/accounts', { code, name: `Agent duty payable ${tag}-${n}`, type: 'Liability' })
  return code
}
const freightRow = async (page: Page, inv: string) => {
  await page.getByTestId('landed-add').click()
  await page.getByTestId('landed-label-0').selectOption('Freight')
  await page.getByTestId('landed-supplier-0').selectOption('s1')
  await page.getByTestId('landed-inv-0').fill(inv)
  await page.getByTestId('landed-amt-0').fill('60')
}
/** the server: a bill for the freight to s1; the duty owed on the account, with no bill; finance sees where it is owed */
const checkPosted = async (page: Page, poNo: string, code: string, shotName: string) => {
  await signIn(page, 'arjun')
  const vs = (await get<Row[]>(page, '/landed-costs')).filter(v => v.poNo === poNo)
  expect(vs).toHaveLength(2)
  const frt = vs.find(v => v.supplierId === 's1')!, duty = vs.find(v => v.payableAccount === code)!
  expect([frt.total, frt.payableAccount ?? null]).toEqual(['60.00', null])
  expect(frt.chargeBillNo).toBeTruthy()
  expect([duty.total, duty.supplierId ?? null, duty.chargeBillNo ?? null]).toEqual(['40.00', null, null])
  expect(frt.receiptId).toBe(duty.receiptId)
  await page.goto('/#/procurement/landed-costs'); await page.reload()
  await page.getByText(duty.docNo, { exact: true }).first().click()
  await expect(page.getByTestId('lcv-owed-on')).toContainText(code)
  await shot(page, shotName)
}

test('Owner: freight billed to its supplier and duty owed on an account, the duty type made with + New on the receipt', async ({ page }) => {
  const code = await dutyAccount(page, 1)
  const po = await order(page)
  await signIn(page, 'layla')
  await openPo(page, po.docNo)
  await page.getByTestId('po-receive').click()
  await expect(page.getByTestId('grn-review')).toBeVisible()
  await freightRow(page, `FRT-${tag}`)
  await page.getByTestId('landed-add').click()
  await page.getByTestId('landed-amt-1').fill('40')
  // + New charge type, from the receipt: a popup over it, every field of the master
  await page.getByTestId('landed-label-1').selectOption('__new')
  const form = page.getByTestId('lct-form')
  await expect(form).toBeVisible()
  await expect(form.getByTestId('lct-account')).toBeVisible()
  await expect(form.getByTestId('lct-vat')).toBeVisible()
  await form.getByTestId('lct-name').fill(`Agent duty ${tag}`)
  await form.getByTestId('lct-account').selectOption(code)
  await shot(page, 'lct-05-new-charge-type-on-receipt')
  await form.getByTestId('lct-save').click()
  await expect(form).toHaveCount(0)
  // picked on the line; what was typed stays; no supplier needed, the reference is optional
  await expect(page.getByTestId('landed-label-1')).toHaveValue(`Agent duty ${tag}`)
  await expect(page.getByTestId('landed-amt-1')).toHaveValue('40')
  await expect(page.getByTestId('landed-amt-0')).toHaveValue('60')
  await expect(page.getByTestId('landed-inv-0')).toHaveValue(`FRT-${tag}`)
  await expect(page.getByTestId('landed-owed-1')).toContainText(code)
  await expect(page.getByTestId('landed-supplier-1')).toHaveCount(0)
  await expect(page.getByTestId('landed-preview-MCB-32')).toContainText('36.00') // by value: MCB-32 takes 60 of the 100, (300 + 60) / 10
  await expect(page.getByTestId('review-post')).toBeEnabled()
  await shot(page, 'lct-06-freight-and-duty-owed-on-account')
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText('Landed costs added')
  await expect(toast(page)).not.toHaveClass(/err/)
  await shot(page, 'lct-07-posted')
  await checkPosted(page, po.docNo, code, 'lct-08-finance-voucher-owed-on')
})

test('Warehouse (Sharjah): picks a charge type owed on an account; may not add charge types, so no + New for them', async ({ page }) => {
  const code = await dutyAccount(page, 2)
  await post(page, '/landed-charge-types', { name: `Clearing duty ${tag}`, payableAccount: code, vatDefault: false })
  const po = await order(page)
  await signIn(page, 'yousuf')
  await openPo(page, po.docNo)
  await page.getByTestId('po-receive').click()
  await freightRow(page, `FRW-${tag}`)
  await page.getByTestId('landed-add').click()
  await expect(page.getByTestId('landed-label-1').locator('option[value="__new"]')).toHaveCount(0)
  await page.getByTestId('landed-label-1').selectOption(`Clearing duty ${tag}`)
  await page.getByTestId('landed-amt-1').fill('40')
  await expect(page.getByTestId('landed-owed-1')).toContainText(code)
  await expect(page.getByTestId('landed-inv-1')).toHaveAttribute('placeholder', 'Reference, optional')
  await shot(page, 'lct-09-warehouse-owed-on-type')
  await page.getByTestId('review-post').click()
  await expect(toast(page)).toContainText('Landed costs added')
  await checkPosted(page, po.docNo, code, 'lct-10-finance-voucher-from-warehouse')
  // the warehouse can see the master but not change it
  await signIn(page, 'yousuf')
  await page.goto('/#/procurement/landed-charge-types')
  await expect(page.getByTestId('lct-list')).toContainText(`Clearing duty ${tag}`)
  await expect(page.getByTestId('lct-new')).toHaveCount(0)
})

test('Sales and HR: no charge type master, and the server refuses to add one', async ({ page }) => {
  for (const who of ['aisha', 'mariam']) {
    await signIn(page, who)
    const r = await page.request.post('/api/landed-charge-types', { data: { name: `Nope ${who} ${tag}` } })
    expect(r.status()).toBe(403)
    await page.goto('/#/procurement/landed-charge-types')
    await expect(page.getByTestId('lct-new')).toHaveCount(0)
    await shot(page, `lct-11-${who}-refused`)
  }
})
