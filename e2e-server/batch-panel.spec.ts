import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { at, batchesDone, drawer, go, KEEPER, kept, KPW, makeKeeper, openBatchList, openBatches, post, shot, signIn, submit, uniq } from './acceptance-helpers'

/* 29 Dec (client: "multiple batch entries in line items create a design issue in the grid"): a line shows its batches as one short
   button and stays one row high whatever their number; they are entered in a panel beside the form, from the bottom on a phone. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ timeout: 120_000, mode: 'serial' })
test.beforeEach(() => forgetBranches())
const n = uniq(), day = (d: number) => new Date(Date.now() + 4 * 3600000 + d * 86400000).toISOString().slice(0, 10)
const LONG = `LOT-2026-DUBAI-WAREHOUSE-NORTH-${n}`
let paint = ''

test.beforeAll(async ({ browser }) => {
  await makeKeeper(browser)
  const page = await browser.newPage(); await signIn(page, 'layla')
  expect((await page.request.put('/api/settings/batches', { data: { batchTracking: true } })).status()).toBe(200)
  paint = (await post(page, '/items', { sku: `BPN-${n}`, brand: 'Generic', name: `Wall paint ${n}`, uom: 'PCS', salePrice: '18', stdCost: '9', batchTracked: true, hasExpiry: true })).sku
  await page.close()
})

const newGrn = async (page: Page, qty = 100) => {
  await go(page, '/#/procurement/receipts'); await at(page, 'grn-new').click(); await at(page, 'pick-without-btn').click()
  await at(page, 'grn-supplier').selectOption('s4'); await at(page, 'grn-wh').selectOption('WH-DXB-MAIN')
  await page.getByTestId('line-add-item').last().selectOption(paint); await at(page, `qty-${paint}`).fill(String(qty))
}
const chip = (page: Page) => page.getByTestId(`line-lot-open-${paint}`)
const rowHeight = async (page: Page) => (await page.locator('tr', { has: chip(page) }).last().boundingBox())!.height
const part = async (page: Page, i: number, batch: string, qty: number | undefined, exp: string) => {
  const end = i > 1 ? `${paint}-${i}` : paint
  await at(page, `line-batch-${end}`).fill(batch); if (qty) await at(page, `line-lotqty-${end}`).fill(String(qty)); await at(page, `line-exp-${end}`).fill(exp)
}
const five = async (page: Page) => {
  for (let i = 1; i <= 5; i++) { if (i > 1) await at(page, `line-lot-add-${paint}`).click(); await part(page, i, `P${i}-${n}`, i > 1 && i < 5 ? 20 : undefined, day(100 - i * 10)); if (i === 2) await at(page, `line-lotqty-${paint}`).fill('20') }
  await at(page, `line-lotqty-${paint}-5`).fill('20')
}

test('Dubai storekeeper: the line is as high with five batches as with none', async ({ page }) => {
  await signIn(page, KEEPER, KPW); await newGrn(page)
  await expect(chip(page)).toHaveText('Enter batch'); await expect(at(page, 'grn-save')).toBeDisabled(); const before = await rowHeight(page); await shot(page, 'panel-01-empty')
  await five(page); await expect(at(page, `line-lot-sum-${paint}`)).toHaveText('100 of 100 in batches'); await shot(page, 'panel-02-five')
  await batchesDone(page); await expect(chip(page)).toHaveText('5 batches'); expect(Math.abs(await rowHeight(page) - before)).toBeLessThan(1); await shot(page, 'panel-03-one-row')
  await at(page, 'grn-save').click(); await kept(page, 'panel-04'); await openBatchList(page, `pdraft-lot-${paint}`)
  await expect(at(page, `pdraft-lot-${paint}`)).toHaveCount(5); await expect(at(page, `pdraft-lot-${paint}`).first()).toContainText(`P5-${n}Expires first`); await shot(page, 'panel-05-draft-list')
  await page.keyboard.press('Escape'); await expect(at(page, 'batch-list')).toHaveCount(0); await expect(at(page, 'pdraft-view')).toBeVisible() // only the panel closes
  await submit(page, 'panel-06')
})

test('the keyboard alone: Enter opens the button, goes from box to box and closes the panel; Escape keeps what was typed', async ({ page }) => {
  await signIn(page, KEEPER, KPW); await newGrn(page, 4)
  await chip(page).focus(); await page.keyboard.press('Enter'); await expect(at(page, `line-batch-${paint}`)).toBeFocused()
  await page.keyboard.type(LONG); await page.keyboard.press('Enter'); await expect(at(page, `line-mfg-${paint}`)).toBeFocused()
  await page.keyboard.press('Enter'); await expect(at(page, `line-exp-${paint}`)).toBeFocused(); await page.getByTestId(`line-exp-${paint}`).fill(day(90)); await page.keyboard.press('Enter')
  await expect(at(page, 'batch-enter')).toHaveCount(0); await expect(chip(page)).toBeFocused(); await expect(page.locator('tr', { has: chip(page) })).toHaveCount(1)
  // a long batch number is cut short; its expiry is always readable, and the button stays inside its cell
  expect(await chip(page).evaluate(e => { const c = e.closest('td')!.getBoundingClientRect(), b = e.getBoundingClientRect(), x = e.querySelector('.bpick-exp')!.getBoundingClientRect(); return b.left >= c.left - 1 && b.right <= c.right + 1 && x.right <= b.right })).toBe(true)
  await expect(chip(page)).toHaveAttribute('title', new RegExp(LONG)); await shot(page, 'panel-07-long-number')
  await openBatches(page, `line-batch-${paint}`); await page.getByTestId(`line-batch-${paint}`).fill('SHORT-1'); await page.keyboard.press('Escape')
  await expect(at(page, 'batch-enter')).toHaveCount(0); await expect(chip(page)).toContainText('SHORT-1'); await expect(drawer(page)).toBeVisible()
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
  const sheet = async (page: Page, name: string) => {
    const b = (await page.getByTestId('batch-enter').boundingBox())!
    expect(b.x).toBe(0); expect(b.width).toBe(390); expect(Math.round(b.y + b.height)).toBe(844); expect(b.y, 'the form is still seen behind it').toBeGreaterThan(60)
    await expect(page.getByTestId('batch-enter-done')).toBeInViewport()
    const small = await page.getByTestId('batch-enter').locator('input, button').evaluateAll(l => l.map(e => [e.getAttribute('data-testid'), Math.round(e.getBoundingClientRect().height)] as const).filter(x => x[1] < 40))
    expect(small, 'every box and button is tall enough for a thumb').toEqual([])
    expect(await page.getByTestId('batch-enter').evaluate(e => [e, ...e.querySelectorAll('.modal-body, .po-lot-part')].filter(x => x.scrollWidth > x.clientWidth + 1).length)).toBe(0)
    await shot(page, name)
  }
  test('Dubai storekeeper: the batches come up from the bottom, in English and in Arabic', async ({ page }) => {
    await signIn(page, KEEPER, KPW); await newGrn(page); await shot(page, 'panel-p1-line'); await five(page); await sheet(page, 'panel-p2-five')
    await batchesDone(page); await expect(chip(page)).toHaveText('5 batches'); await chip(page).scrollIntoViewIfNeeded(); expect((await chip(page).boundingBox())!.height).toBeGreaterThanOrEqual(44); await shot(page, 'panel-p3-line')
    await go(page, '/#/procurement/receipts'); await page.evaluate(() => localStorage.setItem('profix.lang', 'ar')); await go(page, '/#/procurement/receipts')
    if (await page.locator('html').getAttribute('dir') !== 'rtl') await at(page, 'lang-toggle').click()
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl'); await newGrn(page); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await openBatches(page, `line-batch-${paint}`); await at(page, `line-lot-add-${paint}`).click(); await sheet(page, 'panel-p4-arabic')
    await batchesDone(page); await chip(page).scrollIntoViewIfNeeded(); await shot(page, 'panel-p5-arabic-line')
  })
})
