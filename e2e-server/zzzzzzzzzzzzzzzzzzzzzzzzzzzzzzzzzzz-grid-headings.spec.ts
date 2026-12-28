import { test, expect, type Page } from '@playwright/test'
import { billForOrder } from './pick-order'

/* UAT feedback, 17 Dec: on the line items of every transaction screen, a heading did not sit over its column. "Quantity"
   ended over the unit (BOX, PCS) about 136px to the right of the quantity box, and "Unit price" ended over the price
   history button. Now every heading of a line table lines up with its own box: a right-aligned heading ends where its
   box ends, a left-aligned one starts where its box starts. Checked on every transaction screen that has a line table,
   in each role that can open it, at a wide screen, a laptop and a tablet, in English and in Arabic. Phones show each
   line as a card with no headings. The bill matched to a purchase order has its own table of received lines with the
   same price history button; on phones its lines are cards, each box under its own label. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const signIn = async (page: Page, who: string, lang: 'en' | 'ar') => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.evaluate(l => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = l; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }, lang)
  await page.reload()
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 15_000 })
}
const top = (page: Page) => page.locator('.drawer').last()

/** Every line table in the open form: for each heading, how far its text is from the edge of its column's box
 *  (the input or dropdown, or the cell's content when it has none), on the side the heading is aligned to. */
const measure = () => {
  const drawer = [...document.querySelectorAll('.drawer')].pop()
  const rtl = document.documentElement.dir === 'rtl'
  const vis = (e: Element) => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' }
  const textBox = (el: Element) => {
    const rg = document.createRange(); let box: { left: number; right: number } | null = null
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.textContent?.trim() || !n.parentElement || !vis(n.parentElement)) continue
      rg.selectNodeContents(n)
      for (const r of rg.getClientRects()) if (r.width) box = box ? { left: Math.min(box.left, r.left), right: Math.max(box.right, r.right) } : { left: r.left, right: r.right }
    }
    return box
  }
  const out: { head: string; side: string; off: number }[] = []
  drawer?.querySelectorAll('table.line-table, table.jv-table, [data-testid="bill-po-lines"] table').forEach(t => {
    const head = t.querySelector('thead'); if (!head || !vis(head)) return
    const row = [...t.querySelectorAll('tbody > tr')].find(r => vis(r) && r.children.length > 1 && !r.querySelector('td[colspan]'))
    if (!row) return
    const tds: Element[] = []; let c = 0
    for (const td of row.children) { tds[c] = td; c += (td as HTMLTableCellElement).colSpan || 1 }
    c = 0
    for (const th of head.querySelectorAll('tr:last-child > th')) {
      const ci = c; c += (th as HTMLTableCellElement).colSpan || 1
      const td = tds[ci], label = th.textContent?.trim()
      if (!label || !td || !vis(th) || !vis(td)) continue
      const tb = textBox(th); if (!tb) continue
      const ctl = [...td.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=hidden]), select, textarea')].find(vis)
      const kid = [...td.children].find(e => vis(e) && e.tagName !== 'SMALL' && e.children.length)
      const cb = ctl ? ctl.getBoundingClientRect() : kid ? kid.getBoundingClientRect() : textBox(td)
      if (!cb) continue
      const al = getComputedStyle(th).textAlign
      const end = al === 'end' || (al === 'right' && !rtl) || (al === 'left' && rtl)
      const off = end ? (rtl ? cb.left - tb.left : tb.right - cb.right) : (rtl ? cb.right - tb.right : tb.left - cb.left)
      out.push({ head: label, side: end ? 'end' : 'start', off: Math.round(off) })
    }
  })
  return out
}

/** Opens each transaction screen from the Transactions page, adds two lines where it takes items, and checks the headings. */
async function checkAll(page: Page, forms: string[], prep: Record<string, (p: Page) => Promise<void>>) {
  const seen: string[] = []
  for (const id of forms) {
    await page.goto('/#/transactions')
    await expect(page.getByTestId('tx-home')).toBeVisible()
    const btn = page.getByTestId(`tx-new-${id}`)
    if (!await btn.count()) continue // the role cannot raise this one
    await btn.click()
    await expect(top(page)).toBeVisible()
    await prep[id]?.(page)
    const add = top(page).getByTestId('line-add-item')
    if (await add.count() && await add.first().isVisible()) {
      const skus = await add.first().evaluate(s => [...(s as HTMLSelectElement).options].map(o => o.value).filter(v => v && !v.startsWith('__')).slice(0, 2))
      for (const sku of skus) { await add.first().selectOption(sku); await expect(top(page).locator('table.line-table tbody tr').first()).toBeVisible() }
    }
    if (!await top(page).locator(':is(table.line-table, table.jv-table) tbody tr').count()) { await page.keyboard.press('Escape'); continue }
    await page.waitForTimeout(150)
    const m = await page.evaluate(measure)
    expect(m.length, `${id}: no headings measured`).toBeGreaterThan(1)
    const off = m.filter(x => Math.abs(x.off) > 2).map(x => `${x.head} (${x.side}) ${x.off}px`)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/grid-headings-${id}-${page.viewportSize()!.width}-${await page.evaluate(() => document.documentElement.lang)}.png` })
    expect(off, `${id}: headings away from their boxes`).toEqual([])
    seen.push(id)
    await page.keyboard.press('Escape')
  }
  return seen
}

const FORMS = ['enquiry', 'quotation', 'sales-order', 'delivery-invoice', 'delivery-note', 'sales-return', 'material-request', 'rfq', 'purchase-order', 'goods-receipt', 'purchase-bill', 'purchase-return', 'landed-cost', 'transfer', 'material-issue', 'damage', 'journal', 'claim', 'deal']
const PREP: Record<string, (p: Page) => Promise<void>> = {
  'purchase-bill': async p => { await top(p).getByTestId('bill-mode-items').click() },
  'goods-receipt': async p => { await top(p).getByTestId('pick-without-btn').click() },
  'purchase-return': async p => { await top(p).getByTestId('pick-without-btn').click() },
  'sales-return': async p => { await top(p).getByTestId('pick-without-btn').click() },
}

for (const [who, w, lang, least] of [
  ['layla', 1440, 'en', 15], ['layla', 1280, 'ar', 15], ['layla', 768, 'en', 15], // the Owner sees every screen
  ['arjun', 1280, 'en', 3], // Finance: bills, journals, returns
  ['aisha', 1440, 'ar', 3], // Sales: enquiry to invoice
  ['yousuf', 1280, 'en', 3], // Warehouse: receipts, transfers, issues
  ['mariam', 1440, 'en', 1], // HR: expense claims
] as const) test(`line item headings, ${who} at ${w}px in ${lang === 'ar' ? 'Arabic' : 'English'}: every heading sits over its own box`, async ({ page }) => {
  test.setTimeout(240_000)
  await page.setViewportSize({ width: w, height: 900 })
  await signIn(page, who, lang)
  const seen = await checkAll(page, FORMS, PREP)
  test.info().annotations.push({ type: 'screens', description: seen.join(', ') })
  expect(seen.length, `screens checked: ${seen.join(', ')}`).toBeGreaterThanOrEqual(least)
  // the quantity box and its unit keep their place: the heading moved, not the box (16 Dec fixed unit slot)
  if (seen.includes('quotation')) {
    await page.goto('/#/transactions'); await expect(page.getByTestId('tx-home')).toBeVisible(); await page.getByTestId('tx-new-quotation').click()
    const add = top(page).getByTestId('line-add-item')
    const sku = await add.evaluate(s => [...(s as HTMLSelectElement).options].map(o => o.value).find(v => v && !v.startsWith('__'))!)
    await add.selectOption(sku)
    const unit = top(page).locator('td.lc-qty .qty-in').first().locator(':scope > .uom-sel, :scope > span.muted').first()
    const box = await unit.boundingBox()
    expect(Math.round(box!.width)).toBe(w >= 1700 ? 128 : w >= 1400 ? 88 : 76) // 26 Dec: narrower on a laptop and a tablet, for the brand, description and With tax columns
  }
})

test('phone: lines stay cards with their own labels, no heading row to line up', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla', 'en')
  await page.goto('/#/transactions'); await expect(page.getByTestId('tx-home')).toBeVisible(); await page.getByTestId('tx-new-quotation').click()
  const add = top(page).getByTestId('line-add-item')
  const sku = await add.evaluate(s => [...(s as HTMLSelectElement).options].map(o => o.value).find(v => v && !v.startsWith('__'))!)
  await add.selectOption(sku)
  await expect(top(page).locator('table.line-table tbody tr').first()).toBeVisible()
  await expect(top(page).locator('table.line-table thead')).toBeHidden()
  await expect(top(page).locator('td.lc-qty').first()).toHaveAttribute('data-label', 'Quantity')
})

test('bill matched to a purchase order: Unit price sits over the price box, not the history button', async ({ page }) => {
  test.setTimeout(120_000)
  await signIn(page, 'layla', 'en')
  const post = async (path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<{ id: string; status?: string }> }
  const po = await post('/purchase-orders', { supplierId: 's2', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '4', unitPrice: '21.00' }] })
  if (po.status === 'draft') await post(`/purchase-orders/${po.id}/confirm`, {})
  await post(`/purchase-orders/${po.id}/receive`, {})
  for (const [w, lang] of [[1440, 'en'], [1280, 'ar'], [768, 'en'], [390, 'en']] as const) {
    await page.setViewportSize({ width: w, height: 900 })
    if (lang === 'ar') await signIn(page, 'layla', 'ar')
    await page.goto('/#/transactions'); await expect(page.getByTestId('tx-home')).toBeVisible()
    await page.getByTestId('tx-new-purchase-bill').click()
    await billForOrder(page, po.id)
    await expect(top(page).locator('[data-testid="bill-po-lines"] tbody tr').first()).toBeVisible()
    await top(page).locator('[data-testid="bill-po-lines"]').scrollIntoViewIfNeeded()
    const m = await page.evaluate(measure)
    // a phone shows each line as a card (26 Dec): no heading row, the price box carries its own label and is on the screen
    if (w < 760) {
      const cell = top(page).locator('[data-testid="bill-po-lines"] td:has(input[data-testid^="bill-po-price"])').first()
      await expect(cell).toHaveAttribute('data-stack-label', 'Unit price')
      const box = (await cell.locator('input').boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(w)
      continue
    }
    expect(m.map(x => x.head), `${w} ${lang}`).toContain(lang === 'ar' ? 'سعر الوحدة' : 'Unit price')
    expect(m.filter(x => Math.abs(x.off) > 2), `${w} ${lang}: ${JSON.stringify(m)}`).toEqual([])
    if (SHOTS) await top(page).screenshot({ path: `${SHOTS}/grid-heads-bill-from-po-${lang}-${w}.png` })
    if (lang === 'ar') await signIn(page, 'layla', 'en')
  }
})
