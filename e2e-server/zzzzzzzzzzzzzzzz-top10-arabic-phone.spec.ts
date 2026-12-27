import { test, expect, type Page, type Locator } from '@playwright/test'
import { sampleDocuments } from './sample-documents'

/*
 * UAT fourth pass (11 Dec), top fixes 1 to 4: Arabic inside the side panels, numbers left to right inside Arabic text,
 * panels and lists that fit a phone, and Home's quick actions inside the screen. Read only: nothing here saves a record.
 * Signs in as Sales (aisha) and Warehouse Supervisor (yousuf). Screenshots go to SHOTS_DIR when set, one per scenario.
 */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const PW = 'Profix-e2e-2026'
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const top = (page: Page) => page.locator('aside.drawer').last()
const ARABIC = /[؀-ۿ]/
const toArabic = async (page: Page) => {
  if ((await page.locator('html').getAttribute('dir')) !== 'rtl') await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
}
const toEnglish = async (page: Page) => {
  // an open panel covers the top bar: close it first (Discard if it asks)
  for (let i = 0; i < 4 && await page.locator('aside.drawer').count(); i++) {
    const disc = page.getByRole('button', { name: /^(Discard|تجاهل)$/ })
    if (await disc.isVisible().catch(() => false)) await disc.click(); else await page.keyboard.press('Escape')
  }
  if ((await page.locator('html').getAttribute('dir')) === 'rtl') await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
}
/** Opens the first record of a list; false when the list has none in this data. */
const openFirst = async (page: Page, route: string) => {
  await page.goto('/#/' + route)
  const first = page.locator('.table-card .dt tbody tr').first()
  await expect(first).toBeVisible()
  if (await first.locator('.empty-cell').count()) return false
  await first.click()
  await expect(top(page)).toBeVisible()
  return true
}
/** English labels the review saw on the Arabic sales order panel; none may show there now. */
const ENGLISH = ['Ordered', 'Delivered', 'Invoiced', 'Unit price', 'Net price', 'List price', 'Line total', 'This time', 'Delivery note', 'Tax invoice',
  'Sales order', 'Preview / PDF', 'Proforma invoice', 'Create invoice', 'Create delivery note', 'Deliver the rest', 'Invoice delivered goods',
  'Deliver and invoice together', 'Request supplier quotes', 'Change order', "Can't delete", 'Delete', 'Items', 'Date']
const noEnglish = async (where: Locator, what: string) => {
  const text = await where.innerText()
  for (const w of ENGLISH) expect(new RegExp(`\\b${w}\\b`).test(text), `${what} still shows "${w}"`).toBe(false)
}
const fits = async (page: Page, what: string) => {
  const w = await page.evaluate(() => ({ doc: document.scrollingElement!.scrollWidth, vw: window.innerWidth }))
  expect(w.doc, `${what}: the page is wider than the phone`).toBeLessThanOrEqual(w.vw + 1)
}
const drawerFits = async (page: Page, what: string) => {
  const d = await top(page).evaluate(el => ({ sw: el.scrollWidth, cw: el.clientWidth }))
  expect(d.sw, `${what}: the panel scrolls sideways`).toBeLessThanOrEqual(d.cw + 1)
}

test.beforeAll(async ({ request }) => { await sampleDocuments(request) })

test('Arabic sales order panel: stepper, column headings and footer are in Arabic, as Sales', async ({ page }) => {
  await signIn(page, 'aisha')
  await toArabic(page)
  try {
    test.skip(!(await openFirst(page, 'sales/orders')), 'no sales order in this data')
    const d = top(page)
    // the strip under the title (the order's details, and the hint and links with them)
    const steps = d.locator('[data-testid="so-journey"], [data-testid="doc-facts"]').first()
    if (await steps.count()) { await noEnglish(steps, 'stepper'); expect(await steps.innerText()).toMatch(ARABIC) }
    // column headings of the Lines and Deliveries tables
    for (const id of ['so-lines', 'so-deliveries']) {
      const t = d.getByTestId(id)
      if (!(await t.count())) continue
      for (const th of await t.locator('thead th').allInnerTexts()) if (th.trim()) expect(th, `${id}: heading "${th}"`).toMatch(ARABIC)
    }
    // footer: every button with words reads in Arabic, and no known English label is left
    // a saved order can have two: the next step bar at the top and the delete bar at the bottom (both are checked)
    const foot = d.locator('.drawer-foot')
    for (const f of await foot.all()) await noEnglish(f, 'footer')
    // a document number (the "Can't delete" note links the invoice that blocks it, e.g. INV-2026-00026) is not a label to translate
    // a button that is only a document number (the invoice made from the order, INV-2026-00004) is a link, not a word to translate (15 Dec)
    for (const b of await foot.locator('button').allInnerTexts()) if (b.trim() && /[A-Za-z]{3}/.test(b) && !/^[A-Z]{2,5}-\d{4}-\d+$/.test(b.trim())) expect(b, `footer button "${b}"`).toMatch(ARABIC)
    // side cards: the customer card's labels
    const aside = d.locator('.doc-aside')
    if (await aside.count()) for (const w of ['Contact', 'Phone', 'Credit terms']) expect(await aside.innerText()).not.toContain(w)
    await shot(page, 'ap-01-so-panel-arabic-aisha')
  } finally { await toEnglish(page) }
})

test('numbers stay left to right inside Arabic text: phone and credit days on the order panel', async ({ page }) => {
  await signIn(page, 'aisha')
  await toArabic(page)
  try {
    test.skip(!(await openFirst(page, 'sales/orders')), 'no sales order in this data')
    const d = top(page)
    const phone = d.getByTestId('party-phone')
    if (await phone.count()) {
      // the number reads as typed: + first, digits in order, laid out left to right
      expect(await phone.evaluate(el => getComputedStyle(el).direction)).toBe('ltr')
      const txt = (await phone.innerText()).trim()
      expect(txt).toMatch(/^[+\d]/)
    }
    const terms = d.getByTestId('party-credit-terms')
    await expect(terms).toBeVisible()
    const raw = await terms.evaluate(el => el.textContent ?? '')
    expect(raw).toMatch(ARABIC)
    // the day count sits in its own direction isolate, so it is never read as "days 30"
    expect(raw).toMatch(/⁨\d+⁩/)
    await shot(page, 'ap-02-numbers-ltr-aisha')
  } finally { await toEnglish(page) }
})

test('the list labels the review named read in Arabic: Deliver without an order, All branches, Total', async ({ page }) => {
  await signIn(page, 'aisha')
  await toArabic(page)
  try {
    await page.goto('/#/sales/orders')
    await expect(page.locator('.table-card .dt')).toBeVisible()
    const body = await page.locator('main').innerText()
    for (const w of ['Deliver without an order', 'All branches', 'Total (']) expect(body, `still English: ${w}`).not.toContain(w)
    await shot(page, 'ap-03-so-list-arabic-aisha')
  } finally { await toEnglish(page) }
})

for (const who of ['aisha', 'yousuf'] as const) {
  test.describe(`phone 390x844 as ${who}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

    test('lists and panels fit the screen; order lines read as cards; every footer action is reachable', async ({ page }) => {
      test.setTimeout(120_000)
      await signIn(page, who)
      const routes = who === 'aisha' ? ['sales/orders', 'sales/invoices'] : ['inventory/transfers', 'procurement/orders', 'sales/orders']
      let opened = 0
      for (const r of routes) {
        await page.goto('/#/' + r)
        await page.waitForTimeout(400)
        if (!(await page.locator('.table-card .dt').count())) continue // no access to this list for this role
        await fits(page, `${who} ${r}`)
        // filters fold behind one button on a phone; opening it shows every tab again
        const toggle = page.getByTestId('list-filters-toggle')
        if (await toggle.count()) {
          const tabs = page.locator('.toolbar [role="tab"]')
          if (await tabs.count()) {
            await expect(tabs.first()).toBeHidden()
            await toggle.click()
            await expect(tabs.first()).toBeVisible()
            await fits(page, `${who} ${r} filters open`)
            await toggle.click()
          }
          await expect(page.getByTestId('grid-search')).toBeVisible()
        }
        await shot(page, `ap-04-${who}-${r.replace('/', '-')}-phone`)
        const first = page.locator('.table-card .dt tbody tr').first()
        if (!(await first.count()) || (await first.locator('.empty-cell').count())) continue
        await first.click()
        await expect(top(page)).toBeVisible()
        await page.waitForTimeout(400)
        await fits(page, `${who} ${r} panel`)
        await drawerFits(page, `${who} ${r} panel`)
        // a line table shows each line as a card: its headings are hidden and each figure carries its column's name
        const lines = top(page).locator('table.dt-stack').first()
        if (await lines.count()) {
          const cell = lines.locator('tbody tr').first().locator('td').nth(1)
          if (await cell.count()) expect(await cell.getAttribute('data-stack-label')).toBeTruthy()
          const box = (await lines.boundingBox())!
          expect(box.x).toBeGreaterThanOrEqual(-1)
          expect(box.x + box.width).toBeLessThanOrEqual(391)
        }
        // footer: one row inside the screen; when buttons run past it, More shows them all in rows
        // client feedback 16 Dec: a saved document has two such rows, its next steps at the top and Delete at the bottom
        for (const foot of await top(page).locator('.drawer-foot').filter({ visible: true }).all()) {
          const fb = (await foot.boundingBox())!
          expect(fb.x).toBeGreaterThanOrEqual(0)
          expect(fb.x + fb.width).toBeLessThanOrEqual(391)
          const more = foot.getByTestId('drawer-foot-more')
          if (await more.isVisible()) {
            await more.click()
            for (const b of await foot.locator('button:visible').all()) {
              const bb = (await b.boundingBox())!
              expect(bb.x, 'a footer button starts off screen').toBeGreaterThanOrEqual(-1)
              expect(bb.x + bb.width, 'a footer button runs off screen').toBeLessThanOrEqual(391)
            }
            await drawerFits(page, `${who} ${r} footer open`)
          }
          const note = foot.getByTestId('rec-delete-why')
          if (await note.count() && await note.isVisible()) { const nb = (await note.boundingBox())!; expect(nb.width).toBeLessThanOrEqual(390) }
        }
        await shot(page, `ap-05-${who}-${r.replace('/', '-')}-panel-phone`)
        opened++
        await page.keyboard.press('Escape')
      }
      test.skip(opened === 0, `no record ${who} can open in this data`)
    })

    test('Arabic on a phone: the order panel fits right to left', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await signIn(page, who)
      await toArabic(page)
      try {
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/#/sales/orders')
        await page.waitForTimeout(400)
        test.skip(!(await page.locator('.table-card .dt').count()), `${who} has no sales order list`)
        await fits(page, `${who} Arabic sales orders`)
        const first = page.locator('.table-card .dt tbody tr').first()
        test.skip((await first.locator('.empty-cell').count()) > 0, 'no sales order in this data')
        await first.click()
        await expect(top(page)).toBeVisible()
        await fits(page, `${who} Arabic order panel`)
        await drawerFits(page, `${who} Arabic order panel`)
        await shot(page, `ap-06-${who}-so-panel-arabic-phone`)
      } finally {
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.keyboard.press('Escape')
        await toEnglish(page)
      }
    })

    test('Home quick actions sit inside the screen', async ({ page }) => {
      await signIn(page, who)
      await page.goto('/#/')
      await expect(page.getByTestId('home-page')).toBeVisible()
      await fits(page, `${who} Home`)
      const chips = page.locator('[data-testid^="home-quick-"], [data-testid="home-customize"]')
      for (const c of await chips.all()) {
        await expect(c).toBeVisible()
        const b = (await c.boundingBox())!
        expect(b.x, 'a quick action starts off screen').toBeGreaterThanOrEqual(0)
        expect(b.x + b.width, 'a quick action is cut off at the edge').toBeLessThanOrEqual(390)
      }
      await shot(page, `ap-07-${who}-home-quick-phone`)
    })
  })
}
