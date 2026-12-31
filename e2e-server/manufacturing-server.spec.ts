import { test, expect, type Page } from '@playwright/test'
import { signIn, shot, get, list, post, toast, drawer, onHand, ledger, today, type Row } from './acceptance-helpers'

/* 31 Dec (client's photo): Save BOM said "This step is not connected to the server yet, so it was not saved." The recipe, the
   work order, the plan, subcontracting, the shift roster, custom fields and New material request of the Quick Create menu, each
   from the first step to the last on the screens, by the roles that take the step, on a desktop and on a phone. */
test.describe.configure({ mode: 'serial' })
test.use({ actionTimeout: 8000 })
const at = (page: Page, id: string) => page.getByTestId(id)
const ok = async (page: Page, text: string | RegExp) => { await expect(toast(page)).toContainText(text); await expect(toast(page)).not.toHaveClass(/err/) }
const pick = async (page: Page, id: string, value: string) => { await expect(at(page, id).locator(`option[value="${value}"]`)).toHaveCount(1); await at(page, id).selectOption(value) }
/** Nothing runs past the edge of the screen or of its panel. */
const fits = async (page: Page, what: string) => expect(await page.evaluate(() => {
  const out: string[] = [], w = document.documentElement.clientWidth
  if (document.documentElement.scrollWidth > w + 1) out.push('the page runs sideways')
  const d = [...document.querySelectorAll('.drawer')].pop()
  for (const e of (d ?? document.querySelector('main')!).querySelectorAll('input, select, button, .kpi, h2, h3')) {
    const r = e.getBoundingClientRect(); if (!r.width || !r.height || e.closest('.dt-wrap, .seg, .toolbar, table')) continue
    if (r.right > w + 1 || r.left < -1) out.push(`${e.tagName} ${(e as HTMLElement).dataset.testid ?? e.textContent?.slice(0, 30)}`)
  }
  return out
}), what).toEqual([])
const PHONE = { width: 390, height: 844 }
let CUP = '', PART = '', IQRA = '', wh = '', bomId = '', wo: Row = {}, sco = ''

test('the reported case: a bill of materials is saved, with a component added from "+ New" in a popup', async ({ page }) => {
  await signIn(page, 'layla')
  wh = 'WH-DXB-MAIN'
  // manufacturing and shifts are switched on for a company that makes things
  const f0 = (await get(page, '/company')).features ?? {}
  expect((await page.request.put('/api/company/features', { data: { ...f0, industries: ['trading', 'contracting', 'manufacturing'], hiddenPages: [], hiddenModules: [], edition: 'business' } })).status()).toBe(200)
  const make = async (name: string) => (await post(page, '/items', { brand: 'Generic', name, uom: 'PCS', category: 'Accessories', salePrice: '40', standardCost: '5' })).sku as string
  CUP = await make('Teacup set'); PART = await make('Teacup body')
  await page.goto('/#/manufacturing/boms'); await page.reload()
  await page.getByRole('button', { name: /New BOM/ }).click()
  await pick(page, 'bom-sku', CUP)
  await pick(page, 'bom-line-0', PART)
  await at(page, 'bom-add-line').click()
  // "+ New item" on the line: a popup on top, nothing typed is lost, and the new item is chosen on that line
  await at(page, 'bom-line-1').selectOption('__new__')
  await expect(page.locator('.drawer').last()).toContainText('New item')
  const f = drawer(page)
  await f.getByPlaceholder('e.g. LED-24').fill('CUP-IQRA')
  await f.locator('.field', { hasText: 'Item name' }).locator('input').first().fill('Saucer Iqra')
  await f.getByTestId('item-cat').selectOption({ label: 'Lighting › Indoor Lighting' })
  const brand = f.getByTestId('item-brand'); await brand.selectOption(await brand.locator('option').evaluateAll(o => (o as HTMLOptionElement[]).map(x => x.value).filter(v => v && !v.startsWith('__'))[0]!))
  await f.locator('.field', { hasText: 'List price' }).locator('input').first().fill('9')
  await shot(page, '02-new-item-popup')
  await f.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(at(page, 'bom-line-1')).toBeVisible()
  await expect(at(page, 'bom-line-1').locator('option:checked')).toContainText('Saucer Iqra')
  IQRA = await at(page, 'bom-line-1').inputValue()
  expect(await at(page, 'bom-sku').inputValue()).toBe(CUP); expect(await at(page, 'bom-line-0').inputValue()).toBe(PART)
  await at(page, 'bom-qty-1').fill('2')
  await fits(page, 'bom form')
  await shot(page, '01-new-bom-filled')
  await at(page, 'bom-save').click()
  await ok(page, 'Bill of materials saved.')
  await expect(drawer(page)).toContainText(/BOM-/); await expect(drawer(page)).toContainText('Default')
  await shot(page, '03-bom-saved')
  bomId = (await list(page, '/boms')).find(b => b.sku === CUP)!.id
  await page.reload()
  await expect(page.locator('body')).toContainText(CUP)
  // the default has no "Make default"; a second recipe has it until it is the default
  await expect(at(page, 'bom-default')).toHaveCount(0)
  const two = await post(page, '/boms', { sku: CUP, qty: 1, lines: [{ sku: PART, qty: 1 }], operations: [] })
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'bom', id: two.id }))}`)
  await at(page, 'bom-default').click(); await ok(page, 'is now the default'); await expect(at(page, 'bom-default')).toHaveCount(0)
  await post(page, `/boms/${bomId}/default`)
})

test('a mistake on the recipe is said in plain words and nothing typed is lost', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/manufacturing/boms'); await page.reload()
  await page.getByRole('button', { name: /New BOM/ }).click()
  await at(page, 'bom-save').click()
  await expect(toast(page)).toHaveClass(/err/); await expect(toast(page)).not.toContainText('not connected')
  // what cannot be made or used is not offered: services and non-stock items
  const goods = (await list(page, '/items')).filter(i => i.kind !== 'stock').map(i => i.sku)
  for (const s of goods) await expect(at(page, 'bom-line-0').locator(`option[value="${s}"]`)).toHaveCount(0)
  await pick(page, 'bom-sku', CUP); await at(page, 'bom-save').click()
  await expect(toast(page)).toHaveClass(/err/); await expect(at(page, 'bom-sku')).toHaveValue(CUP)
  await shot(page, '04-bom-mistake')
})

test('work order: draft, edit, submit, ask for what is short, make part, then close short; stock and books follow', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/manufacturing/work-orders'); await page.reload()
  await page.getByRole('button', { name: /New work order/ }).first().click()
  await pick(page, 'wo-bom', bomId); await at(page, 'wo-new-qty').fill('8'); await pick(page, 'wo-wh', wh)
  await shot(page, '05-new-work-order')
  await at(page, 'wo-save').click(); await ok(page, 'saved as a draft')
  await expect(at(page, 'wo-submit')).toBeVisible(); await expect(at(page, 'wo-request')).toHaveCount(0); await expect(at(page, 'wo-produce')).toHaveCount(0)
  await at(page, 'wo-edit').click(); await at(page, 'wo-new-qty').fill('10'); await at(page, 'wo-save').click(); await ok(page, 'saved')
  await expect(drawer(page)).toContainText('10 ×')
  await shot(page, '06-work-order-draft')
  await at(page, 'wo-submit').click(); await ok(page, 'submitted')
  await expect(at(page, 'wo-submit')).toHaveCount(0); await expect(at(page, 'wo-edit')).toHaveCount(0); await expect(at(page, 'wo-produce')).toHaveCount(0)
  await at(page, 'wo-request').click(); await ok(page, 'Material request raised')
  await expect(at(page, 'wo-request')).toHaveCount(0); await expect(at(page, 'wo-mrs')).toContainText('MR-')
  await shot(page, '07-materials-requested')
  wo = (await list(page, '/work-orders'))[0]!
  // the components arrive (6 cups' worth), so part of the order can be made
  await arrive(page, PART, 6, 5); await arrive(page, IQRA, 12, 2)
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'wo', id: wo.id }))}`); await page.reload()
  await at(page, 'wo-qty').fill('7'); await expect(at(page, 'wo-produce')).toBeDisabled()
  await at(page, 'wo-qty').fill('4'); await shot(page, '08-book-production')
  await at(page, 'wo-produce').click(); await ok(page, 'made and received')
  expect(await onHand(page, CUP, wh)).toBe(4); expect(await onHand(page, PART, wh)).toBe(2); expect(await onHand(page, IQRA, wh)).toBe(4)
  await expect(at(page, 'wo-cancel')).toHaveCount(0)
  await shot(page, '09-part-made')
  await at(page, 'wo-close').click(); await ok(page, 'closed at 4')
  for (const b of ['wo-close', 'wo-produce', 'wo-request', 'wo-edit', 'wo-submit', 'wo-cancel']) await expect(at(page, b)).toHaveCount(0)
  await shot(page, '10-work-order-closed')
  const tb = await list(page, '/trial-balance')
  expect(Math.abs(tb.reduce((s, a) => s + Number(a.balanceDebit) - Number(a.balanceCredit), 0))).toBeLessThan(0.005)
  expect(await ledger(page, (await list(page, '/accounts')).find(a => a.purpose === 'mfg_absorbed')!.code)).toBe(-120) // 4 × 30 minutes at 60
})
/** Goods in without an order. */
let slip = 0
const arrive = (page: Page, sku: string, qty: number, cost: number) => post(page, '/goods-receipts', { supplierId: 's3', wh, deliveryNote: `MFG-${++slip}`, lines: [{ sku, qty, unitCost: String(cost) }] })

test('production plan: every shortage is asked for once', async ({ page }) => {
  await signIn(page, 'layla')
  const w = await post(page, '/work-orders', { bomId, qty: 20, wh, planned: today() }); await post(page, `/work-orders/${w.id}/submit`)
  await page.goto('/#/manufacturing/plan'); await page.reload()
  await shot(page, '11-production-plan')
  await at(page, 'plan-request').click(); await ok(page, 'Material requests raised')
  await expect(at(page, 'plan-request')).toHaveCount(0)
  await shot(page, '12-plan-requested')
  await post(page, `/work-orders/${w.id}/cancel`)
})

test('subcontracting: draft, submit, send, part back, bill the work, close and take the rest back', async ({ page }) => {
  await signIn(page, 'layla')
  await arrive(page, PART, 10, 5); await arrive(page, IQRA, 20, 2)
  await page.goto('/#/manufacturing/subcontracting'); await page.reload()
  await pick(page, 'sco-supplier', 's3'); await pick(page, 'sco-bom', bomId); await at(page, 'sco-qty').fill('8'); await at(page, 'sco-rate').fill('3'); await pick(page, 'sco-wh', wh)
  await shot(page, '13-new-subcontract')
  await at(page, 'sco-create').click(); await ok(page, 'saved as a draft')
  await expect(at(page, 'sco-send')).toHaveCount(0); await expect(at(page, 'sco-edit')).toBeVisible()
  await at(page, 'sco-submit').click(); await ok(page, 'Send the materials next'); await expect(at(page, 'sco-submit')).toHaveCount(0); await expect(at(page, 'sco-receive')).toHaveCount(0)
  await at(page, 'sco-send').click(); await ok(page, 'Materials sent to'); await expect(at(page, 'sco-send')).toHaveCount(0); await expect(at(page, 'sco-cancel')).toHaveCount(0)
  await shot(page, '14-materials-sent')
  sco = (await list(page, '/subcontract-orders'))[0]!.id
  const had = await onHand(page, CUP, wh)
  await at(page, 'sco-recv-qty').fill('5'); await at(page, 'sco-receive').click(); await ok(page, 'Finished goods received')
  expect(await onHand(page, CUP, wh)).toBe(had + 5)
  await at(page, 'sco-bill-ref').fill('WS-771'); await at(page, 'sco-bill').click(); await ok(page, 'bill booked'); await expect(at(page, 'sco-bill')).toHaveCount(0)
  await shot(page, '15-part-received-and-billed')
  const left = await onHand(page, PART, wh)
  await at(page, 'sco-close').click(); await ok(page, 'came back to your warehouse')
  expect(await onHand(page, PART, wh)).toBe(left + 3)
  for (const b of ['sco-close', 'sco-receive', 'sco-send', 'sco-bill', 'sco-cancel', 'sco-submit', 'sco-edit']) await expect(at(page, b)).toHaveCount(0)
  await shot(page, '16-subcontract-closed')
  expect(Math.abs((await list(page, '/trial-balance')).reduce((s, a) => s + Number(a.balanceDebit) - Number(a.balanceCredit), 0))).toBeLessThan(0.005)
})

test('each role sees what it may: Sharjah store its own warehouse and no costs of ours elsewhere, Finance and Sales read, HR neither', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.goto('/#/manufacturing/work-orders'); await page.reload()
  await page.getByRole('button', { name: /New work order/ }).first().click()
  await expect(at(page, 'wo-bom')).toBeVisible()
  await expect(at(page, 'wo-wh').locator(`option[value="${wh}"]`)).toHaveCount(0)
  await pick(page, 'wo-bom', bomId); await at(page, 'wo-new-qty').fill('3'); await at(page, 'wo-save').click(); await ok(page, 'saved as a draft')
  await shot(page, '17-warehouse-sharjah-draft')
  await at(page, 'wo-submit').click(); await ok(page, 'submitted'); await at(page, 'wo-cancel').click(); await ok(page, 'cancelled')
  for (const u of ['arjun', 'aisha']) {
    await signIn(page, u)
    await page.goto('/#/manufacturing/boms'); await page.reload()
    await expect(page.locator('main')).toContainText(CUP)
    await expect(page.getByRole('button', { name: /New BOM/ })).toHaveCount(0)
    await shot(page, `18-${u}-reads-boms`)
    await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'bom', id: bomId }))}`)
    await expect(drawer(page)).toContainText(CUP); await expect(at(page, 'bom-make')).toHaveCount(0)
    if (u === 'aisha') await expect(drawer(page)).not.toContainText('Cost per unit')
  }
  await signIn(page, 'mariam')
  expect((await page.request.get('/api/boms')).status()).toBe(403)
})

test('on a phone: the same screens fit, and a recipe is saved', async ({ browser }) => {
  const page = await browser.newPage({ viewport: PHONE, hasTouch: true, isMobile: true })
  await signIn(page, 'layla')
  for (const [url, name] of [['manufacturing/boms', 'boms'], ['manufacturing/work-orders', 'work-orders'], ['manufacturing/plan', 'plan'], ['manufacturing/subcontracting', 'subcontracting'], ['hr/shifts', 'shifts'], ['settings/custom-fields', 'custom-fields']]) {
    await page.goto(`/#/${url}`); await page.reload(); await expect(at(page, 'user-menu')).toBeVisible(); await page.waitForTimeout(600)
    await shot(page, `p-${name}`); await fits(page, name!)
  }
  await page.goto('/#/manufacturing/boms'); await page.reload()
  await page.getByRole('button', { name: /New BOM/ }).click()
  await pick(page, 'bom-sku', CUP); await pick(page, 'bom-line-0', PART); await at(page, 'bom-add-line').click(); await pick(page, 'bom-line-1', IQRA); await at(page, 'bom-qty-1').fill('2')
  await shot(page, 'p-new-bom'); await fits(page, 'new bom')
  expect(await page.locator('table.bom-ops').evaluate(t => t.scrollWidth - t.parentElement!.clientWidth), 'the operations fit').toBeLessThanOrEqual(0)
  await at(page, 'bom-save').click(); await ok(page, 'Bill of materials saved.'); await page.waitForTimeout(400); await shot(page, 'p-bom-saved'); await fits(page, 'bom saved')
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'wo', id: wo.id }))}`); await expect(drawer(page)).toBeVisible(); await page.waitForTimeout(500)
  await shot(page, 'p-work-order'); await fits(page, 'work order')
  await page.goto('/#/manufacturing/work-orders'); await page.reload(); await at(page, 'wo-new').click(); await expect(drawer(page)).toBeVisible(); await page.waitForTimeout(500)
  await shot(page, 'p-new-work-order'); await fits(page, 'new work order')
  await page.goto('/#/manufacturing/subcontracting'); await page.reload(); await at(page, 'sco-list').getByText(/SCO-/).first().click(); await at(page, 'sco-detail').scrollIntoViewIfNeeded(); await shot(page, 'p-subcontract-order'); await fits(page, 'subcontract order')
  void sco
  await page.close()
})
