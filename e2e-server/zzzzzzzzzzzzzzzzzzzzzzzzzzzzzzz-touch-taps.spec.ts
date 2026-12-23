import { test, expect, devices, type Page, type Locator } from '@playwright/test'

/*
 * Every tap counts (client, 23 Dec: "In phone ... sometimes touch is not working properly").
 *  - the first tap after a press and hold works, also when the hold turned into a scroll (it was swallowed);
 *  - a tap beside an open list only closes the list, and does not press what lies under it (Back closed the form);
 *  - a row's other actions sit in the row's own card, not over the buttons at the top of the list;
 *  - controls take quick taps one by one (no double-tap zoom), and a mouse still shows the hover cards.
 * Real touch events go in through the browser's own input, not a scripted click. Screenshots go to TOUCH_DIR when set.
 */
const PW = 'Profix-e2e-2026'
const DIR = process.env.TOUCH_DIR
const { defaultBrowserType: _a, ...IPHONE } = devices['iPhone 14']
const { defaultBrowserType: _b, ...ANDROID } = devices['Pixel 7']
const { defaultBrowserType: _c, ...IPAD } = devices['iPad Pro 11']
const shot = async (page: Page, name: string) => { if (DIR) await page.screenshot({ path: `${DIR}/${name}.png` }) }

async function signIn(page: Page, who: string) {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const go = async (page: Page, route: string) => { await page.evaluate(h => { location.hash = h }, '#/' + route); await page.waitForTimeout(600) }
const middle = async (l: Locator) => { const b = (await l.boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 } }

/** A finger: down, rest for `ms`, move up by `drag`, and off. */
async function finger(page: Page, pt: { x: number; y: number }, ms = 50, drag = 0) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] })
  await page.waitForTimeout(ms)
  for (let d = 10; d <= drag; d += 10) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: pt.x, y: pt.y - d }] }); await page.waitForTimeout(16) }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.waitForTimeout(300)
  await cdp.detach()
}

for (const [device, use] of [['Android phone', ANDROID], ['iPhone', IPHONE], ['iPad', IPAD]] as const) {
  test.describe(device, () => {
    test.use({ ...use, timezoneId: 'Asia/Dubai' })
    const tag = device.replace(' ', '-').toLowerCase()

    for (const [who, list, name] of [['layla', 'inventory/items', '.item-cell-name'], ['aisha', 'sales/customers', 'button.link'], ['yousuf', 'inventory/items', '.item-cell-name'], ['arjun', 'procurement/suppliers', 'button.link']] as const) {
      test(`${who}: the first tap after a hold that became a scroll works (${list})`, async ({ page }) => {
        await signIn(page, who)
        await go(page, list)
        const rec = page.locator(`main .dt ${name}, main .dt [data-rec]`).filter({ visible: true }).first()
        await rec.evaluate(e => e.scrollIntoView({ block: 'center' })); await page.waitForTimeout(300)
        await finger(page, await middle(rec), 750, 60)
        await expect(page.locator('.rp-card')).toBeVisible()
        await shot(page, `${tag}-${who}-1-card-after-hold`)
        // one tap on the card's own close button is enough
        await finger(page, await middle(page.locator('.rp-card button').first()))
        await shot(page, `${tag}-${who}-2-after-one-tap-on-close`)
        await expect(page.locator('.rp-card')).toHaveCount(0)
      })
    }

    test('a hold on a field name that shows its help does not take the next tap', async ({ page }) => {
      await signIn(page, 'aisha')
      await go(page, 'sales/invoices')
      await page.locator('main button').filter({ hasText: /New invoice/ }).first().tap()
      const label = page.locator('.drawer .paper-lbl[data-fh], .drawer dt[data-fh]').filter({ visible: true }).first()
      await label.evaluate(e => e.scrollIntoView({ block: 'center' })); await page.waitForTimeout(300)
      await finger(page, await middle(label), 750, 60)
      await expect(page.getByTestId('field-help-pop')).toBeVisible()
      await shot(page, `${tag}-help-after-hold`)
      const find = page.locator('.drawer button').filter({ hasText: /Find items/ }).first()
      await find.evaluate(e => e.scrollIntoView({ block: 'center' })); await page.waitForTimeout(200)
      await finger(page, await middle(find))
      await shot(page, `${tag}-find-items-one-tap`)
      await expect(page.locator('.ip-row').first()).toBeVisible()
    })

    test('a tap beside an open list closes the list only; the form and what was typed stay', async ({ page }) => {
      await signIn(page, 'aisha')
      await go(page, 'sales/invoices')
      await page.locator('main button').filter({ hasText: /New invoice/ }).first().tap()
      const back = page.locator('.drawer button').filter({ visible: true }).first()
      const under = await middle(back)
      await finger(page, await middle(page.locator('.drawer').getByTestId('so-customer')))
      await expect(page.getByTestId('select-search')).toBeVisible()
      await shot(page, `${tag}-list-open`)
      await finger(page, under)
      await shot(page, `${tag}-after-tap-beside-list`)
      await expect(page.getByTestId('select-search')).toHaveCount(0)
      await expect(page.locator('.drawer')).toBeVisible()
      // and the next tap on the field opens it again; a customer is picked by touch
      await finger(page, await middle(page.locator('.drawer').getByTestId('so-customer')))
      await page.getByTestId('select-search-input').fill('Blue Dhow')
      await finger(page, await middle(page.locator('.ss-pop .ss-opt', { hasText: 'Blue Dhow' }).first()))
      await expect(page.locator('.drawer').getByTestId('so-customer').locator('option:checked')).toHaveText(/Blue Dhow/)
    })

    test('a row\'s other actions open inside that row, and quick taps are not a zoom', async ({ page }) => {
      await signIn(page, 'layla')
      await go(page, 'inventory/items')
      const more = page.getByTestId('row-more').first()
      await more.evaluate(e => e.scrollIntoView({ block: 'center' })); await page.waitForTimeout(200)
      await finger(page, await middle(more))
      const acts = page.locator('.acts-open .row-acts'), row = page.locator('tr', { has: page.locator('.acts-open') })
      await expect(acts).toBeVisible()
      await shot(page, `${tag}-row-actions`)
      const a = (await acts.boundingBox())!, r = (await row.boundingBox())!
      expect(a.y).toBeGreaterThanOrEqual(r.y - 4); expect(a.y + a.height).toBeLessThanOrEqual(r.y + r.height + 4)
      expect(await more.evaluate(e => getComputedStyle(e).touchAction)).toBe('manipulation')
    })

    test('pipeline: one tap opens a deal, and its Move buttons are in view', async ({ page }) => {
      await signIn(page, 'aisha')
      await go(page, 'crm/pipeline')
      const deal = page.locator('.deal').first()
      if (await deal.count() === 0) {
        expect((await page.request.post('/api/deals', { data: { title: 'Lobby lighting', customerId: 'c5', expectedClose: '2027-03-31', amount: '1200' } })).ok()).toBe(true)
        await page.reload(); await expect(deal).toBeVisible()
      }
      await deal.evaluate(e => e.scrollIntoView({ block: 'center' })); await page.waitForTimeout(200)
      await expect(deal.locator('.deal-move')).toBeVisible()
      await shot(page, `${tag}-deal`)
      await finger(page, await middle(deal.locator('.deal-title')))
      await expect(page.locator('.drawer')).toBeVisible()
    })
  })
}

test.describe('laptop with a mouse', () => {
  test('hover still shows the record card and the row actions; the list closes on a click elsewhere', async ({ page }) => {
    await signIn(page, 'layla')
    await go(page, 'inventory/items')
    await page.locator('main .item-cell-name, main .dt [data-rec]').filter({ visible: true }).first().hover()
    await expect(page.locator('.rp-card')).toBeVisible()
    await page.mouse.move(5, 5)
    await page.getByTestId('branch-select').click()
    await expect(page.getByTestId('select-search')).toBeVisible()
    await page.mouse.click(700, 5)
    await expect(page.getByTestId('select-search')).toHaveCount(0)
    expect(await page.getByTestId('row-more').first().evaluate(e => getComputedStyle(e).touchAction)).toBe('auto')
  })
})
