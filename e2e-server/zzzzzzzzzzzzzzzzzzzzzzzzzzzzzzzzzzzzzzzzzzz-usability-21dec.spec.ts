import { test, expect, type Page } from '@playwright/test'

/* Usability and alignment pass, 21 Dec (before the client's UAT testing): every screen was opened in every role, in
   English and Arabic, at 1440, 1280, 1024, 820 and 768 px and on iPhone (393 px) and Android (412 px) screens. What was
   out of line, and is checked here:
   1. the red unread count on Alerts covered the word's last letters on a wide screen;
   2. on a tablet a list page's title column shrank to a thin strip and its warehouse picker ran under Report view;
   3. on a tablet the Columns chooser opened past the screen edge;
   4. a list's tools broke apart when the toolbar wrapped (Full screen alone at the start of a second row);
   5. Sales Performance: the Salesman and Area headings sat on the other side from the names under them;
   6. Attendance: the number boxes ran the full column width and, in Arabic, pushed the Overtime column off the card;
   7. Home on a phone: a two-line quick button had its + far from its words;
   8. upright iPad (768 and 820 px): a document's lines ran past the card and Remove fell off the screen. The owner picked
      a tighter table that slides sideways inside its card, with Remove and Insert held in view at the row's end. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const signIn = async (page: Page, who: string, lang: 'en' | 'ar' = 'en') => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.evaluate(l => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = l; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }, lang)
  await page.reload()
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 15_000 })
}
const open = async (page: Page, hash: string) => {
  await page.goto(`/#/${hash}`)
  await expect(page.locator('main h1').first()).toBeVisible({ timeout: 10_000 })
  await expect(page.getByText('Loading…')).toHaveCount(0, { timeout: 10_000 }).catch(() => {})
  await page.waitForTimeout(300)
}
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/usability-${name}.png` }) }
const overlap = (a: { left: number; right: number; top: number; bottom: number }, b: typeof a) =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))

for (const lang of ['en', 'ar'] as const) test(`1. Alerts at 1440 px in ${lang === 'ar' ? 'Arabic' : 'English'}: the unread count sits beside the word, not on it`, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await signIn(page, 'layla', lang)
  await open(page, 'reports/home')
  const n = await page.getByTestId('notif-count').count()
  test.skip(n === 0, 'no unread alerts in this database')
  const r = await page.getByTestId('notif-btn').evaluate(b => { const g = (e: Element) => e.getBoundingClientRect().toJSON(); return { word: g(b.querySelector('.hide-sm')!), count: g(b.querySelector('.notif-count')!), btn: g(b) } })
  expect(overlap(r.word, r.count), JSON.stringify(r)).toBe(0)
  expect(r.count.left >= r.btn.left - 1 && r.count.right <= r.btn.right + 1, 'the count stays inside its button').toBe(true)
  await shot(page, `alerts-1440-${lang}`)
})

for (const w of [768, 820, 1024]) test(`2 and 3. tablet ${w} px: list headers keep a readable title column, nothing runs under the buttons, Columns opens on screen`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: 1024 })
  await signIn(page, 'layla')
  for (const hash of ['sales/orders', 'sales/invoices', 'inventory/items', 'procurement/orders', 'crm/customers']) {
    await open(page, hash)
    const m = await page.evaluate(() => {
      const head = document.querySelector('main .page-header')!, first = head.firstElementChild!, acts = head.querySelector(':scope > .page-actions')
      const g = (e: Element) => e.getBoundingClientRect().toJSON()
      const parts = [...first.querySelectorAll('h1, .scope, .page-sub .muted')].map(g)
      return { title: g(first), parts, acts: acts ? [...acts.querySelectorAll('button, a, input, select, label')].filter(e => e.getBoundingClientRect().width > 0).map(g) : [], docW: document.documentElement.scrollWidth, vw: innerWidth }
    })
    expect(m.title.width, `${hash}: title column ${m.title.width}px`).toBeGreaterThanOrEqual(300)
    for (const p of m.parts) for (const a of m.acts) expect(overlap(p, a), `${hash}: header text under a button`).toBe(0)
    expect(m.docW, `${hash}: page wider than the screen`).toBeLessThanOrEqual(m.vw)
    if (await page.getByTestId('list-columns').isVisible().catch(() => false)) {
      await page.getByTestId('list-columns').locator('summary').click()
      const pop = await page.locator('.col-chooser-pop').first().evaluate(e => e.getBoundingClientRect().toJSON())
      expect(pop.left, `${hash}: Columns list past the start edge`).toBeGreaterThanOrEqual(-1)
      expect(pop.right, `${hash}: Columns list past the end edge`).toBeLessThanOrEqual(w + 1)
      if (hash === 'inventory/items') await shot(page, `tablet-${w}-columns-open`)
      await page.getByTestId('list-columns').locator('summary').click()
    }
    if (hash === 'sales/orders') await shot(page, `tablet-${w}-sales-orders`)
  }
})

for (const [w, who] of [[1440, 'layla'], [1280, 'layla'], [1280, 'arjun'], [1440, 'aisha'], [1280, 'yousuf']] as const) test(`4. lists at ${w} px as ${who}: the count and list tools stay together on the end side`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: 900 })
  await signIn(page, who)
  const lists = { layla: ['sales/invoices', 'sales/orders', 'procurement/orders', 'finance/bills', 'finance/receipts', 'inventory/items'], arjun: ['finance/bills', 'finance/receipts', 'finance/supplier-payments', 'sales/invoices'], aisha: ['sales/quotations', 'sales/orders', 'sales/invoices'], yousuf: ['inventory/items', 'inventory/transfers', 'procurement/receipts'] }[who]
  for (const hash of lists) {
    await open(page, hash)
    const fs = page.locator('main .toolbar [data-testid=full-view]').first()
    if (!(await fs.isVisible().catch(() => false))) continue
    const m = await fs.evaluate(f => {
      const bar = f.closest('.toolbar')!, rtl = getComputedStyle(bar).direction === 'rtl', b = bar.getBoundingClientRect(), pad = parseFloat(getComputedStyle(bar).paddingInlineEnd)
      const r = f.getBoundingClientRect(), rf = f.previousElementSibling!.getBoundingClientRect() // the tool beside it: Refresh is beside Help since 22 Dec
      const mid = (x: DOMRect) => x.top + x.height / 2
      return { gap: rtl ? r.left - (b.left + pad) : (b.right - pad) - r.right, sameRow: Math.abs(mid(r) - mid(rf)) < 8, inTools: !!f.closest('.list-tools') }
    })
    // the group ends at the toolbar's end edge, and Full screen never sits alone on a row away from the other tools
    expect(Math.abs(m.gap), `${hash}: Full screen is ${m.gap}px from the toolbar's end`).toBeLessThanOrEqual(2)
    expect(m.sameRow, `${hash}: Full screen apart from the other tools`).toBe(true)
    expect(m.inTools, `${hash}: Full screen is in the list tools group`).toBe(true)
  }
  await shot(page, `tools-${w}-${who}`)
})

test('4b. phones: the list tools fold behind Filters as before, and the count stays in view', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 })
  await signIn(page, 'layla')
  await open(page, 'sales/invoices')
  await expect(page.getByTestId('list-count')).toBeVisible()
  await expect(page.getByTestId('full-view')).toBeHidden()
  await page.getByTestId('list-filters-toggle').click()
  await expect(page.getByTestId('screen-refresh')).toBeVisible() // one Refresh, beside Help
  await expect(page.getByTestId('full-view')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(393)
  await shot(page, 'phone-tools-open')
})

for (const lang of ['en', 'ar'] as const) test(`5. Sales Performance in ${lang === 'ar' ? 'Arabic' : 'English'}: the Salesman and Area headings line up with the names under them`, async ({ page }) => {
  await signIn(page, 'layla', lang)
  await open(page, 'reports/sales-performance')
  const grid = page.getByTestId('sp-target-grid')
  await expect(grid).toBeVisible()
  const al = await grid.evaluate(g => { const t = g.querySelector('table')!; const h = t.querySelectorAll('thead th'), r = t.querySelector('tbody tr')!.children
    return [0, 1].map(i => [getComputedStyle(h[i]!).textAlign, getComputedStyle(r[i]!).textAlign]) })
  for (const [head, cell] of al) expect(head).toBe(cell)
})

for (const [lang, w] of [['en', 1440], ['ar', 1440], ['ar', 1280]] as const) test(`6. Attendance at ${w} px in ${lang === 'ar' ? 'Arabic' : 'English'}: the boxes fit their numbers and the table stays on its card`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: 900 })
  await signIn(page, 'mariam', lang)
  await open(page, 'hr/attendance')
  const t = page.getByTestId('att-table')
  await expect(t).toBeVisible()
  const m = await t.evaluate(tb => { const card = tb.closest('.card')!.getBoundingClientRect(); const ins = [...tb.querySelectorAll('input.num-input')]
    return { inside: [...tb.querySelectorAll('th')].every(h => { const r = h.getBoundingClientRect(); return r.left >= card.left - 1 && r.right <= card.right + 1 }), widths: ins.map(i => i.getBoundingClientRect().width), align: ins.map(i => getComputedStyle(i).textAlign) } })
  expect(m.inside, 'every heading inside the card').toBe(true)
  expect(m.widths.length).toBeGreaterThan(0)
  for (const x of m.widths) expect(x).toBeLessThanOrEqual(130)
  for (const a of m.align) expect(a).toBe('end')
  await shot(page, `attendance-${lang}-${w}`)
})

for (const [name, w, h] of [['iPhone', 393, 852], ['Android', 412, 915]] as const) test(`7. Home on ${name} (${w} px): each quick button's + sits next to its words`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: h })
  await signIn(page, 'layla')
  await open(page, 'reports/home')
  const gaps = await page.locator('.hd-actions > .hd-quick').evaluateAll(bs => bs.map(b => {
    const icon = b.querySelector('svg')!.getBoundingClientRect(), range = document.createRange(); range.selectNodeContents(b)
    const words = [...range.getClientRects()].filter(r => r.width > 2 && r.left >= icon.right - 1)
    const first = words.sort((a, c) => a.top - c.top || a.left - c.left)[0]
    return first ? first.left - icon.right : 0 }))
  expect(gaps.length).toBeGreaterThan(0)
  for (const g of gaps) expect(g, `gap between + and the words: ${g}px`).toBeLessThanOrEqual(12)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(w)
  await shot(page, `home-${name}`)
})

/* 8. Tablet document lines: Owner on the invoice, Sales on the quotation, Finance on the purchase order, the storekeeper
   on a transfer; English and Arabic at 768, 820 and 1024 px. */
const docs = [
  { who: 'layla', hash: 'sales/invoices', name: 'invoice' },
  { who: 'aisha', hash: 'sales/quotations', name: 'quotation' },
  { who: 'arjun', hash: 'procurement/orders', name: 'purchase order' },
  { who: 'yousuf', hash: 'inventory/transfers', name: 'transfer' },
] as const
for (const d of docs) for (const [lang, w] of [['en', 820], ['ar', 820], ['en', 768], ['ar', 768], ['en', 1024]] as const) test(`8. New ${d.name} at ${w} px in ${lang === 'ar' ? 'Arabic' : 'English'}: lines stay on the card, Remove stays in view, tax on one line`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: 1180 })
  await signIn(page, d.who, lang)
  await open(page, d.hash)
  await page.locator('main .page-header button:visible, main .page-actions button:visible').filter({ hasText: /New|جديد/ }).first().click()
  const dr = page.locator('.drawer').last()
  await expect(dr).toBeVisible()
  const add = dr.getByTestId('line-add-item')
  const vals = await add.locator('option').evaluateAll(os => (os as HTMLOptionElement[]).filter(o => o.value && !/^\s*\+|New item|صنف جديد/.test(o.textContent || '')).map(o => o.value))
  for (const v of vals.slice(0, 6)) { await add.selectOption(v); await page.waitForTimeout(120) }
  const t = dr.locator('table.line-table').first()
  await expect(t.locator('tbody tr')).toHaveCount(Math.min(6, vals.length))
  await t.scrollIntoViewIfNeeded()
  const m = await t.evaluate(tb => {
    const box = tb.parentElement!, card = tb.closest('.paper, .card') || box
    const bb = box.getBoundingClientRect(), cb = card.getBoundingClientRect()
    const rm = [...tb.querySelectorAll('tbody tr td.lc-remove')].map(c => c.getBoundingClientRect())
    const tax = [...tb.querySelectorAll('td.lc-tax select')].map(s => s.getBoundingClientRect().height)
    return { boxIn: bb.left >= cb.left - 1 && bb.right <= cb.right + 1, slides: tb.getBoundingClientRect().width <= bb.width + 1 || ['auto', 'scroll'].includes(getComputedStyle(box).overflowX),
      rmIn: rm.every(r => r.width > 0 && r.left >= bb.left - 1 && r.right <= bb.right + 1), tax, over: document.documentElement.scrollWidth - innerWidth }
  })
  expect(m.over, 'the page itself does not slide sideways').toBeLessThanOrEqual(1)
  expect(m.boxIn, 'the lines stay inside their card').toBe(true)
  expect(m.slides, 'a table wider than its card slides inside the card').toBe(true)
  expect(m.rmIn, 'Remove and Insert are in view on every line').toBe(true)
  for (const h of m.tax) expect(h, 'the tax box keeps to one line').toBeLessThanOrEqual(50)
  await expect(t.locator('tbody tr').first().locator('td.lc-remove button').last()).toBeInViewport()
  // slide to the far end: the last column comes fully into view, and Remove is still there
  await t.evaluate(tb => { const box = tb.parentElement!; box.scrollLeft = getComputedStyle(tb).direction === 'rtl' ? -box.scrollWidth : box.scrollWidth })
  const end = await t.evaluate(tb => { const box = tb.parentElement!.getBoundingClientRect(); const cells = [...tb.querySelectorAll('thead th')].filter(th => !th.matches(':last-child')).map(th => th.getBoundingClientRect()); const far = getComputedStyle(tb).direction === 'rtl' ? cells.reduce((a, c) => c.left < a.left ? c : a) : cells.reduce((a, c) => c.right > a.right ? c : a); return far.left >= box.left - 1 && far.right <= box.right + 1 })
  expect(end, 'after sliding, the last column is fully in view').toBe(true)
  await t.evaluate(tb => { tb.parentElement!.scrollLeft = 0 })
  await shot(page, `lines-${d.name.replace(' ', '-')}-${w}-${lang}`)
})
