import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Round 16 (the gaps left by the 15 Dec usability brief), each from the first step to the last:
   - Contrast: the first headline card on a page (white text on its colour) keeps at least 4.5:1 at its lightest corner.
     Measured on the pixels behind the label, with the text hidden (HR Employees' Headcount card was 4.24:1 before).
   - Form errors: after a failed save, the "Required" note under each field is linked to that field (aria-describedby),
     so it is read out with the field, together with the field's help; typing in the field takes the note and the link away.
   - Home: a "More" button beside the header's quick starts lists the other everyday starts (receive goods, transfer
     stock, returns, paying a supplier) for the role, each only with the right to create it. Click, keyboard and
     Escape work; a pick opens the document straight away. The four header buttons are unchanged.
   - Protected: the desktop top menu still opens in place; the header's four quick starts and Customize home stay. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }) }
const signIn = async (page: Page, who = 'layla') => {
  const r = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })
  expect(r.status(), await r.text()).toBe(200)
}
const settle = async (page: Page) => { await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(400) }
const dr = (page: Page) => page.locator('[aria-modal="true"]').last()

/** Worst contrast (5th percentile, so edge pixels of letters do not count) between an element's own text colour and the
 *  pixels behind it, with the text hidden while the picture is taken. Worked out in the page from the screenshot. */
async function worstContrast(page: Page, sel: string) {
  const el = page.locator(sel).first()
  await expect(el).toBeVisible()
  const fg = await el.evaluate((e: HTMLElement) => { const c = getComputedStyle(e).color; for (const x of [e, ...e.querySelectorAll<HTMLElement>('*')]) { x.dataset.r16 = x.style.color; x.style.color = 'transparent' } return c })
  const box = (await el.boundingBox())!
  const png = await page.screenshot({ clip: box })
  await el.evaluate((e: HTMLElement) => { for (const x of [e, ...e.querySelectorAll<HTMLElement>('*')]) x.style.color = x.dataset.r16 ?? '' })
  return page.evaluate(async ({ b64, fg }) => {
    const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode()
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height
    const g = c.getContext('2d')!; g.drawImage(img, 0, 0)
    const d = g.getImageData(0, 0, c.width, c.height).data
    const ch = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
    const L = (r: number, gg: number, b: number) => 0.2126 * ch(r) + 0.7152 * ch(gg) + 0.0722 * ch(b)
    const [fr, fgg, fb] = (fg.match(/[\d.]+/g) ?? []).map(Number)
    const lf = L(fr, fgg, fb)
    const rs: number[] = []
    for (let i = 0; i < d.length; i += 4) { const lb = L(d[i], d[i + 1], d[i + 2]); rs.push((Math.max(lf, lb) + 0.05) / (Math.min(lf, lb) + 0.05)) }
    rs.sort((a, b) => a - b)
    return rs[Math.floor(rs.length * 0.05)]
  }, { b64: png.toString('base64'), fg })
}

test.beforeEach(async ({ page }) => { await forgetBranches(page) })

test('the first headline card keeps white text at 4.5:1 or more (HR Employees, Owner Home, Customers)', async ({ page }) => {
  await signIn(page)
  for (const route of ['#/hr/employees', '#/crm/customers', '#/masters/items']) {
    await page.goto('/' + route); await settle(page)
    const first = '.page-anim > div > .kpis:not(.kpis ~ .kpis) > .kpi:first-child:not(.kpi-rich):not(.kpi-red):not(.kpi-amber)'
    if (!(await page.locator(first).count())) continue
    const r = await worstContrast(page, `${first} .kpi-label`)
    expect(r, `${route} first card label`).toBeGreaterThanOrEqual(4.5)
  }
  await page.goto('/#/hr/employees'); await settle(page)
  await shot(page, 'r16-after-hr-card-contrast')
})

test('a required-field note is linked to its field, and goes when the field is filled', async ({ page }) => {
  await signIn(page)
  await page.goto('/#/inventory/items'); await settle(page)
  await page.getByRole('button', { name: 'New item' }).click()
  await expect(dr(page).getByTestId('item-sku')).toBeVisible()
  await dr(page).getByTestId('item-save').click()
  const name = dr(page).getByTestId('item-sku')
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  const notes = await page.evaluate(() => [...document.querySelectorAll('[aria-invalid="true"]')].map(c => (c.getAttribute('aria-describedby') ?? '').split(/\s+/).map(id => document.getElementById(id)?.textContent?.trim() ?? '')))
  expect(notes.length).toBeGreaterThanOrEqual(2)
  for (const n of notes) { expect(n[0]).toBe('Required'); expect(n.length, 'the field help stays linked too').toBeGreaterThanOrEqual(2) }
  await shot(page, 'r16-after-required-linked')
  await name.fill('Round 16 linked note')
  await expect(name).not.toHaveAttribute('aria-invalid', 'true')
  const left = await name.evaluate(c => (c.getAttribute('aria-describedby') ?? '').split(/\s+/).map(id => document.getElementById(id)?.textContent?.trim() ?? ''))
  expect(left).not.toContain('Required')
  expect(left.length, 'the help is still linked').toBeGreaterThanOrEqual(1)
})

test('Home: More lists the other everyday starts; click, keyboard and Escape; a pick opens the document', async ({ page }) => {
  await signIn(page)
  await page.goto('/#/home'); await settle(page)
  // the four header starts and Customize home are unchanged
  for (const id of ['delivery-invoice', 'quotation', 'receipt', 'purchase-order']) await expect(page.getByTestId(`home-quick-${id}`)).toBeVisible()
  await expect(page.getByTestId('home-customize')).toBeVisible()
  const more = page.getByTestId('home-quick-more')
  await expect(more).toHaveAttribute('aria-expanded', 'false')
  // the More button reads like its neighbours: white text on the dark header, not on a white pill
  expect(await worstContrast(page, '[data-testid="home-quick-more"]'), 'More button text').toBeGreaterThanOrEqual(4.5)
  await more.click()
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  const list = page.getByTestId('home-quick-more-list')
  for (const id of ['goods-receipt', 'transfer', 'sales-return', 'purchase-return', 'sales-order', 'payment']) await expect(list.getByTestId(`home-quick-more-${id}`)).toBeVisible()
  // nothing already on the header shows twice
  for (const id of ['delivery-invoice', 'quotation', 'receipt', 'purchase-order']) await expect(list.getByTestId(`home-quick-more-${id}`)).toHaveCount(0)
  // nothing cuts the list off: the last start in it can actually be pressed where it shows
  const lastOnTop = async () => list.locator('li:last-child button').evaluate((b: HTMLElement) => { const r = b.getBoundingClientRect(); return r.bottom <= innerHeight && b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) })
  expect(await lastOnTop(), 'the whole list shows').toBe(true)
  await expect(list.getByTestId('home-quick-more-goods-receipt'), 'opening puts focus on the first start').toBeFocused()
  await shot(page, 'r16-after-home-more')
  // Escape closes the list and puts focus back on More
  await page.keyboard.press('Escape')
  await expect(list).toHaveCount(0)
  await expect(more).toBeFocused()
  // keyboard: Enter opens with focus on the first start; the arrows move; Tab past the last closes and goes on to Customize home
  await page.keyboard.press('Enter')
  await expect(list).toBeVisible()
  await expect(list.getByTestId('home-quick-more-goods-receipt')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(list.getByTestId('home-quick-more-transfer')).toBeFocused()
  await page.keyboard.press('End')
  await page.keyboard.press('Tab')
  await expect(list).toHaveCount(0)
  await expect(page.getByTestId('home-customize')).toBeFocused()
  await more.focus(); await page.keyboard.press('Enter')
  await expect(list).toBeVisible()
  // a click outside closes it
  await page.getByTestId('home-title').or(page.locator('.hd-title')).first().click()
  await expect(list).toHaveCount(0)
  // two taps: More, Transfer stock opens a new transfer
  await more.click(); await list.getByTestId('home-quick-more-transfer').click()
  await expect(dr(page)).toBeVisible()
  await expect(dr(page)).toContainText(/transfer/i)
  await shot(page, 'r16-after-home-more-transfer')
  await page.keyboard.press('Escape')
  const discard = page.getByRole('button', { name: 'Discard' })
  if (await discard.isVisible().catch(() => false)) await discard.click()
  // two taps: More, Receive goods opens the receive-goods start
  await more.click(); await list.getByTestId('home-quick-more-goods-receipt').click()
  await expect(dr(page)).toBeVisible()
})

test('Home More follows each role\'s rights: Finance, Sales, Warehouse and HR', async ({ page }) => {
  const want: Record<string, { has: string[]; not: string[] }> = {
    arjun: { has: ['payment', 'sales-return', 'journal'], not: ['goods-receipt'] },
    aisha: { has: [], not: ['payment', 'journal', 'goods-receipt'] }, // money received is already on her header
    yousuf: { has: ['material-issue'], not: ['payment', 'journal', 'sales-return'] },
    mariam: { has: [], not: ['payment', 'goods-receipt', 'sales-return', 'journal'] },
  }
  for (const [who, w] of Object.entries(want)) {
    await page.context().clearCookies()
    await signIn(page, who)
    await page.goto('/#/home'); await settle(page)
    const more = page.getByTestId('home-quick-more')
    if (w.has.length) await expect(more, `${who} sees More`).toBeVisible()
    if (await more.count()) {
      await more.click()
      const list = page.getByTestId('home-quick-more-list')
      for (const id of w.has) await expect(list.getByTestId(`home-quick-more-${id}`), `${who} ${id}`).toBeVisible()
      for (const id of w.not) await expect(list.getByTestId(`home-quick-more-${id}`), `${who} ${id}`).toHaveCount(0)
      await shot(page, `r16-after-home-more-${who}`)
      await page.keyboard.press('Escape')
    } else await shot(page, `r16-after-home-no-more-${who}`)
  }
})

test('protected: the top menu opens in place, and a phone keeps the header starts in reach', async ({ page }) => {
  await signIn(page)
  await page.goto('/#/crm/customers'); await settle(page)
  await page.getByRole('button', { name: 'Masters', exact: true }).first().click()
  await expect(page).toHaveURL(/#\/crm\/customers/)
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/#/home'); await settle(page)
  await expect(page.getByTestId('home-quick-more')).toBeVisible()
  await page.getByTestId('home-quick-more').click()
  const list = page.getByTestId('home-quick-more-list')
  const box = await list.boundingBox()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(391)
  const lastShows = await list.locator('li:last-child button').evaluate((b: HTMLElement) => { b.scrollIntoView({ block: 'nearest' }); const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) })
  expect(lastShows, 'every start in the list can be reached on a phone').toBe(true)
  const over = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)
  expect(over, 'no sideways page scroll on a phone').toBe(false)
  await shot(page, 'r16-after-home-more-phone')
})
