import { test, expect, devices, type Page } from '@playwright/test'

/*
 * Phones and tablets (mobile review 15 Dec): no iPhone zoom when a box is tapped (16px text in boxes on touch screens),
 * finger-sized buttons, the phone top bar sliding away while scrolling down, no record card popping over a dropdown sheet
 * after a tap, the tablet top menu opening by a tap, and the app installable on the home screen (manifest, app worker,
 * offline page, "Install app" with the iPhone steps). A laptop with a mouse keeps its 15px boxes.
 * Screenshots go to MOBILE_DIR when set.
 */
const PW = 'Profix-e2e-2026'
const DIR = process.env.MOBILE_DIR
const { defaultBrowserType: _a, ...IPHONE } = devices['iPhone 14']
const { defaultBrowserType: _b, ...IPAD } = devices['iPad Pro 11']
const shot = async (page: Page, name: string) => { if (DIR) await page.screenshot({ path: `${DIR}/${name}.png` }) }

async function signIn(page: Page, who: string) {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const go = async (page: Page, route: string) => { await page.evaluate(h => { location.hash = h }, '#/' + route); await page.waitForTimeout(500) }
const fontOf = (page: Page, sel: string) => page.locator(sel).first().evaluate(e => getComputedStyle(e).fontSize)

test.describe('iPhone', () => {
  test.use({ ...IPHONE, timezoneId: 'Asia/Dubai' })

  test('boxes do not make the iPhone zoom, the top bar slides away and comes back, buttons are finger-sized', async ({ page }) => {
    await signIn(page, 'aisha')
    await go(page, 'sales/invoices')
    expect(await fontOf(page, '[data-testid="global-search"]')).toBe('16px')
    expect(await fontOf(page, '[data-testid="branch-select"]')).toBe('16px')
    const nb = (await page.locator('main button').filter({ hasText: /New invoice/ }).first().boundingBox())!
    expect(nb.height).toBeGreaterThanOrEqual(40)
    // a long page: scroll down, the bar goes; scroll up a little, it is back
    await go(page, 'inventory/items')
    const bar = page.locator('header.topbar')
    await page.evaluate(() => window.scrollTo(0, 600)); await page.waitForTimeout(400)
    await page.evaluate(() => window.scrollBy(0, 200)); await page.waitForTimeout(500)
    await expect(bar).toHaveClass(/tb-slid/)
    expect((await bar.boundingBox())!.y + (await bar.boundingBox())!.height).toBeLessThanOrEqual(1)
    await shot(page, 'mt-01-iphone-bar-slid')
    await page.evaluate(() => window.scrollBy(0, -60)); await page.waitForTimeout(500)
    await expect(bar).not.toHaveClass(/tb-slid/)
    await expect(page.getByTestId('user-menu')).toBeInViewport()
    await shot(page, 'mt-02-iphone-bar-back')
  })

  test('a tap on a dropdown opens its list, not a record card over it; the invoice posts by touch', async ({ page }) => {
    await signIn(page, 'aisha')
    await go(page, 'sales/invoices')
    await page.locator('main button').filter({ hasText: /New invoice/ }).first().tap()
    // the customer box: when the branch has an open order, "Invoice a sales order instead" is the first box of the form
    await page.locator('.drawer').getByTestId('so-customer').tap()
    await expect(page.getByTestId('select-search')).toBeVisible()
    await page.waitForTimeout(900)
    await expect(page.locator('.rp-card')).toHaveCount(0)
    expect(await fontOf(page, '[data-testid="select-search-input"]')).toBe('16px')
    await shot(page, 'mt-03-iphone-customer-sheet')
    await page.getByTestId('select-search-input').fill('Blue Dhow')
    await page.locator('.ss-pop .ss-opt', { hasText: 'Blue Dhow' }).first().tap()
    await expect(page.getByTestId('select-search')).toHaveCount(0)
    await page.getByTestId('line-add-item').scrollIntoViewIfNeeded()
    await page.getByTestId('line-add-item').tap()
    await page.getByTestId('select-search-input').fill('LED')
    await page.waitForTimeout(900)
    await expect(page.locator('.rp-card')).toHaveCount(0)
    await page.locator('.ss-pop .ss-opt').first().tap()
    const post = page.getByTestId('inv-save') // Save since 21 Dec: it was Post before drafts came first
    await expect(post).toBeEnabled()
    await post.tap()
    await expect(page.locator('.toast').first()).toBeVisible()
    // the message spans the phone, above the bottom bar
    const tb = (await page.locator('.toast').first().boundingBox())!
    expect(tb.width).toBeGreaterThan(300)
    await shot(page, 'mt-04-iphone-invoice-posted')
  })

  test('installable: manifest, app worker, offline page, and Install app shows the iPhone steps', async ({ page, request }) => {
    const man = await (await request.get('/site.webmanifest')).json()
    expect(man.display).toBe('standalone')
    expect(man.start_url).toBeTruthy()
    expect(man.icons.some((i: { sizes: string; purpose?: string }) => i.sizes === '512x512' && i.purpose === 'maskable')).toBe(true)
    for (const i of man.icons) expect((await request.get('/' + i.src.replace('./', ''))).status()).toBe(200)
    const sw = await request.get('/sw.js'); expect(sw.status()).toBe(200)
    expect(await sw.text()).toContain("/api/")
    const off = await request.get('/offline.html'); expect(off.status()).toBe(200)
    expect(await off.text()).toContain('You are offline')
    await signIn(page, 'aisha')
    await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute('content', 'yes')
    await page.getByTestId('user-menu').tap()
    await expect(page.getByTestId('install-app')).toBeVisible()
    await page.getByTestId('install-app').tap()
    await expect(page.getByTestId('install-steps')).toBeVisible()
    await expect(page.getByTestId('install-steps')).toContainText('Add to Home Screen')
    await shot(page, 'mt-05-iphone-install-steps')
    await page.getByTestId('install-steps-ok').tap()
    await expect(page.getByTestId('install-steps')).toHaveCount(0)
    // the app worker takes charge of the page (installable on Android and Chrome)
    await page.reload()
    await expect.poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())), { timeout: 15_000 }).toBe(true)
    // figures still come from the server: an /api call is never answered by the worker's store
    const cached = await page.evaluate(async () => { const keys = await caches.keys(); let n = 0; for (const k of keys) for (const r of await (await caches.open(k)).keys()) if (new URL(r.url).pathname.startsWith('/api/')) n++; return n })
    expect(cached).toBe(0)
  })
})

test.describe('iPad', () => {
  test.use({ ...IPAD, timezoneId: 'Asia/Dubai' })
  test('the top menu opens by a tap, boxes are 16px and menu links are finger-sized', async ({ page }) => {
    await signIn(page, 'layla')
    await go(page, 'sales/invoices')
    expect(await fontOf(page, '[data-testid="global-search"]')).toBe('16px')
    const btn = page.locator('.tn-btn').nth(2)
    await btn.tap()
    await expect(page.locator('.tn-menu')).toBeVisible()
    const h = (await btn.boundingBox())!.height
    expect(h).toBeGreaterThanOrEqual(40)
    await shot(page, 'mt-06-ipad-menu-tap')
  })
})

test.describe('laptop with a mouse', () => {
  test('keeps its look: same box text sizes, no Install app without the browser offer', async ({ page }) => {
    await signIn(page, 'layla')
    await go(page, 'sales/invoices')
    await go(page, 'inventory/items')
    // the top search and branch boxes keep their laptop text size (14px and 13.5px), under the 16px of touch screens
    expect(await fontOf(page, '[data-testid="global-search"]')).toBe('14px')
    expect(await fontOf(page, '[data-testid="branch-select"]')).toBe('13.5px')
    // the sort buttons in the column headers keep their laptop height
    expect((await page.locator('.th-btn').first().boundingBox())!.height).toBeLessThan(30)
    await page.getByTestId('user-menu').click()
    await expect(page.getByTestId('install-app')).toHaveCount(0)
  })
})
