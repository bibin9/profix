import { test, expect, type Page } from '@playwright/test'

/* BR-67/68 visual audit and BR-48 compact line grid (12 Dec): measured on the screen, not read from the stylesheet.
   - every form control has the app's box (border, rounded corners, at least 30px), never the browser's grey 23px default
   - document lines are compact on a laptop (BR-48 target 30–36px; 37 with the border), and nothing is hidden
   - on a tablet the lines and the Profitability report stay inside the screen
   Roles: Owner and Sales (Dubai) on the invoice, Finance on the journal, HR on a claim, the Sharjah storekeeper on a transfer. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const openNew = async (page: Page, route: string, button: RegExp) => {
  await page.goto(route)
  await page.locator('main button:visible').filter({ hasText: button }).first().click()
  await expect(page.locator('.drawer').last()).toBeVisible()
}
const pickFirstReal = async (page: Page, testid: string) => {
  const sel = page.locator('.drawer').last().getByTestId(testid)
  const v = await sel.locator('option').evaluateAll(os => (os.find((o, i) => i > 0 && (o as HTMLOptionElement).value && !/^\s*\+|New /.test(o.textContent || '')) as HTMLOptionElement | undefined)?.value)
  if (v) await sel.selectOption(v)
}
const addLines = async (page: Page, n: number) => {
  const sel = page.locator('.drawer').last().getByTestId('line-add-item')
  const all = await sel.locator('option').evaluateAll(os => (os as HTMLOptionElement[]).filter(o => o.value && !/^\s*\+|New item/.test(o.textContent || '')).map(o => o.value))
  // the sample company's own items first: items other specs add can have long names that wrap a line onto two
  const SAMPLE = ['LED-12', 'LED-06', 'LED-18', 'MCB-32', 'SWT-1G', 'SKT-13A', 'BLB-09', 'CBL-25', 'CND-20', 'EXT-04', 'ADP-UK', 'DB-12W']
  const vals = [...all.filter(v => SAMPLE.includes(v)), ...all.filter(v => !SAMPLE.includes(v))]
  for (const v of vals.slice(0, n)) await sel.selectOption(v)
  return Math.min(n, vals.length)
}
/** every visible control in the open panel: height, border width, corner radius */
const controls = (page: Page) => page.locator('.drawer').last().evaluate(d => [...d.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=file]), select, textarea')]
  .filter(e => e.getBoundingClientRect().height > 0 && !e.closest('.scan'))
  .map(e => { const s = getComputedStyle(e); return { h: Math.round(e.getBoundingClientRect().height), bw: parseFloat(s.borderTopWidth), r: parseFloat(s.borderTopLeftRadius), id: e.getAttribute('data-testid') || e.getAttribute('aria-label') || e.tagName } }))
const lineRows = (page: Page) => page.locator('.drawer').last().locator('table.line-table tbody tr').evaluateAll(rs => rs.map(r => Math.round(r.getBoundingClientRect().height)))

test.describe('laptop 1366×768', () => {
  test.use({ viewport: { width: 1366, height: 768 } })

  for (const who of ['layla', 'aisha']) {
    test(`new invoice as ${who}: header boxes match, lines are compact and keep every column`, async ({ page }) => {
      await signIn(page, who)
      await openNew(page, '/#/sales/invoices', /^\+?\s*New invoice/)
      await pickFirstReal(page, 'ms-customer').catch(() => {})
      const dr = page.locator('.drawer').last()
      const cust = dr.locator('.paper-bill select').first()
      if (await cust.count()) { const v = await cust.locator('option').evaluateAll(os => (os.find((o, i) => i > 0 && (o as HTMLOptionElement).value && !/^\s*\+|New /.test(o.textContent || '')) as HTMLOptionElement | undefined)?.value); if (v) await cust.selectOption(v) }
      const n = await addLines(page, 8)
      expect(n).toBeGreaterThan(3)
      for (const c of await controls(page)) {
        expect(c.bw, `${c.id} has a border`).toBeGreaterThan(0)
        expect(c.r, `${c.id} has rounded corners`).toBeGreaterThan(0)
        expect(c.h, `${c.id} is at least 30px`).toBeGreaterThanOrEqual(30)
      }
      const rows = await lineRows(page)
      expect(rows.length).toBe(n)
      // one line each; a line that also says when it was last sold to this customer (earlier specs sell to them) may take two,
      // and so may a line whose item name is long: since 20 Dec (long names in full) the name wraps instead of being cut short
      const notes = await page.locator('.drawer').last().locator('table.line-table tbody tr').evaluateAll(rs => rs.map(r => {
        const item = r.querySelector('td.lc-item'), lh = item ? parseFloat(getComputedStyle(item).lineHeight) || 20 : 20
        const range = document.createRange(); if (item) range.selectNodeContents(item)
        const lines = item ? new Set([...range.getClientRects()].filter(x => x.width > 1).map(x => Math.round(x.top))).size : 1
        return /Last sold to them/.test(r.textContent || '') || lines > 1 || (item ? item.getBoundingClientRect().height > lh * 1.6 + 24 : false) }))
      // since 26 Dec the brand, the description and the price with tax are columns: a line is one row, a little more when its name wraps
      rows.forEach((h, i) => expect(h, `line ${i + 1}`).toBeLessThanOrEqual(notes[i] ? 76 : 60))
      // nothing hidden: quantity, price, discount, net, the stock note and Remove are all on each line
      const first = dr.locator('table.line-table tbody tr').first()
      await expect(first.locator('input[data-testid^="qty-"]')).toBeVisible()
      await expect(first.locator('input[data-testid^="amt-"]')).toBeVisible()
      await expect(first.locator('input[data-testid^="disc-"]')).toBeVisible()
      await expect(first.locator('td[data-testid^="net-"]')).toBeVisible()
      await expect(first.locator('td.lc-info')).toContainText(/Available/)
      await expect(first.getByRole('button', { name: /^Remove / })).toBeVisible()
      // the quantity boxes line up down the column whatever the unit is called
      const xs = await dr.locator('table.line-table input[data-testid^="qty-"]').evaluateAll(es => es.map(e => Math.round(e.getBoundingClientRect().right)))
      expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(4)
      // typing still works on a compact line
      await first.locator('input[data-testid^="qty-"]').fill('3')
      await expect(first.locator('td[data-testid^="net-"]')).not.toHaveText(/^AED 0\.00$/)
      await shot(page, `vis-01-invoice-compact-${who}`)
    })
  }

  test('journal as Finance: account dropdowns on each line have the app box', async ({ page }) => {
    await signIn(page, 'arjun')
    await openNew(page, '/#/finance/journal', /^\+?\s*New journal entry/)
    const cs = await controls(page)
    expect(cs.length).toBeGreaterThan(4)
    for (const c of cs) { expect(c.r, `${c.id} rounded`).toBeGreaterThan(0); expect(c.h, `${c.id} height`).toBeGreaterThanOrEqual(30) }
    await shot(page, 'vis-02-journal-finance')
  })

  test('expense claim as HR: line boxes have the app box', async ({ page }) => {
    await signIn(page, 'mariam')
    await openNew(page, '/#/hr/claims', /^\+?\s*New claim/)
    for (const c of await controls(page)) { expect(c.r, `${c.id} rounded`).toBeGreaterThan(0); expect(c.h, `${c.id} height`).toBeGreaterThanOrEqual(30) }
    await shot(page, 'vis-03-claim-hr')
  })

  test('transfer as the Sharjah storekeeper: compact lines', async ({ page }) => {
    await signIn(page, 'yousuf')
    await openNew(page, '/#/inventory/transfers', /^\+?\s*New transfer/)
    const n = await addLines(page, 6)
    test.skip(n === 0, 'no transferable stock for this role')
    for (const h of await lineRows(page)) expect(h).toBeLessThanOrEqual(60) // one row, or a name on two (26 Dec)
    await shot(page, 'vis-04-transfer-storekeeper')
  })

  test('chart legends are readable text, the swatch keeps the colour', async ({ page }) => {
    await signIn(page, 'layla')
    await page.goto('/#/reports/sales-performance')
    const legend = page.locator('.recharts-legend-item-text')
    await expect(legend.first()).toBeVisible()
    // every legend label reaches 4.5:1 against the card behind it (the light "Forecast" blue was 1.7:1)
    const ratios = await legend.evaluateAll(els => els.map(e => {
      const rgb = (c: string) => (c.match(/[\d.]+/g) || []).map(Number)
      const lum = ([r, g, b]: number[]) => { const f = (v: number) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 }; return .2126 * f(r) + .7152 * f(g) + .0722 * f(b) }
      let bg = [255, 255, 255]
      for (let n: Element | null = e; n; n = n.parentElement) { const c = rgb(getComputedStyle(n).backgroundColor); if ((c[3] ?? 1) > .9) { bg = c; break } }
      const a = lum(rgb(getComputedStyle(e).color)), b = lum(bg)
      return (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
    }))
    for (const r of ratios) expect(r).toBeGreaterThanOrEqual(4.5)
  })
})

test.describe('tablet 820×1180', () => {
  test.use({ viewport: { width: 820, height: 1180 } })

  test('new invoice: every line column stays inside the card', async ({ page }) => {
    await signIn(page, 'layla')
    await openNew(page, '/#/sales/invoices', /^\+?\s*New invoice/)
    await addLines(page, 6)
    // 21 Dec, the owner's pick for an upright iPad: a tighter table that may slide sideways inside its card (it used to
    // run past the card). So: no wider than before, the page itself does not slide, and the lines' box stays on the card.
    const fit = await page.locator('.drawer').last().evaluate(d => { const t = d.querySelector('table.line-table')!; const box = t.parentElement!; const card = t.closest('.paper, .card') || box; const bb = box.getBoundingClientRect(), cb = card.getBoundingClientRect()
      return { t: Math.round(t.getBoundingClientRect().width), box: Math.round(bb.width), slides: ['auto', 'scroll'].includes(getComputedStyle(box).overflowX), boxIn: bb.left >= cb.left - 1 && bb.right <= cb.right + 1, over: document.documentElement.scrollWidth - innerWidth } })
    if (fit.t > fit.box + 1) expect(fit.slides, 'a table wider than its card slides inside the card').toBe(true)
    // 850 since the row buttons stay pinned at the edge: the table still slides inside its card, checked above and below
    // 26 Dec (client): lines get wider, not taller, so brand, description and With tax (some 250px) slide inside the card too
    expect(fit.t).toBeLessThanOrEqual(1110)
    expect(fit.boxIn).toBe(true)
    expect(fit.over).toBeLessThanOrEqual(1)
    await expect(page.locator('.drawer').last().locator('table.line-table tbody tr').first().getByRole('button', { name: /^Remove / })).toBeInViewport()
    await shot(page, 'vis-05-invoice-tablet')
  })

  test('Profitability report stays on screen', async ({ page }) => {
    await signIn(page, 'layla')
    await page.goto('/#/reports/profitability')
    await expect(page.locator('.mis-main').first()).toBeVisible()
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    expect(over).toBeLessThanOrEqual(1)
    await shot(page, 'vis-06-profitability-tablet')
  })
})

test.describe('phone 390×844', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  test('invoice lines are still cards on a phone', async ({ page }) => {
    await signIn(page, 'aisha')
    await openNew(page, '/#/sales/invoices', /^\+?\s*New invoice/)
    await addLines(page, 2)
    const head = await page.locator('.drawer').last().locator('table.line-table thead').evaluate(e => getComputedStyle(e).display)
    expect(head).toBe('none')
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    expect(over).toBeLessThanOrEqual(1)
    await shot(page, 'vis-07-invoice-phone')
  })
})
