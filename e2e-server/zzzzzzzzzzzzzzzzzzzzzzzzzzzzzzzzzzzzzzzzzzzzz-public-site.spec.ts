import { test, expect, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'

/* Step 6, PR 1 of 4 (24 Dec): the public pages under /site. Every page in English and Arabic (right to left), at iPhone,
   Android, tablet and desktop widths, light and dark: the links between them, the language switch, Book a demo from the
   settings file, no trial button (trialSignup is false), prices marked as placeholders, Sign in going to the sign-in page,
   and "/" still the sign-in page. Signed in, no role sees a link to /site. Screenshots go to SHOTS_DIR, by default
   /mnt/project-files/reports/public-site/shots. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR ?? '/mnt/project-files/reports/public-site/shots'
try { mkdirSync(SHOTS, { recursive: true }) } catch { /* no folder: no pictures */ }
const shot = async (page: Page, name: string) => { try { await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) } catch { /* pictures are a by-product */ } }

const PAGES = [
  { id: 'home', path: '/site', en: 'Stock, sales and VAT for UAE trading companies, in one place', ar: 'المخزون والمبيعات وضريبة القيمة المضافة لشركات التجارة في الإمارات، في مكان واحد' },
  { id: 'compliance', path: '/site/compliance', en: 'UAE compliance', ar: 'الامتثال في الإمارات' },
  { id: 'tally', path: '/site/tally', en: 'Moving from Tally', ar: 'الانتقال من Tally' },
  { id: 'pricing', path: '/site/pricing', en: 'Pricing', ar: 'الأسعار' },
  { id: 'questions', path: '/site/questions', en: 'Questions', ar: 'الأسئلة' },
] as const
const WIDTHS = [
  { id: 'iphone', width: 390, height: 844, mobile: true },
  { id: 'android', width: 412, height: 915, mobile: true },
  { id: 'tablet', width: 820, height: 1180, mobile: true },
  { id: 'desktop', width: 1440, height: 900, mobile: false },
] as const

/** Nothing sticks out sideways: the page is no wider than the screen. */
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
/** Every link and button that can be pressed is at least 44 px tall (tap targets on phones). */
const smallTargets = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.pub a, .pub button, .pub summary')]
  .filter(e => e.offsetParent && !e.closest('.pub-skip') && !e.closest('p, li:not(.pub-nav li):not(.pub-foot li)'))
  .filter(e => e.getBoundingClientRect().height < 43.5).map(e => e.textContent?.trim()))

for (const w of WIDTHS) for (const lang of ['en', 'ar'] as const) test(`public pages · ${w.id} · ${lang}`, async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: w.width, height: w.height }, isMobile: w.mobile, hasTouch: w.mobile, colorScheme: lang === 'ar' && w.id === 'android' ? 'dark' : 'light' })
  const page = await ctx.newPage()
  const asked: string[] = []
  page.on('request', r => { if (r.url().includes('/api/')) asked.push(new URL(r.url()).pathname) })
  for (const p of PAGES) {
    const url = lang === 'ar' ? `${p.path}?lang=ar` : p.path
    await page.goto(url)
    await expect(page.getByTestId(`pub-page-${p.id}`)).toBeVisible()
    await expect(page.locator('h1')).toHaveText(p[lang])
    await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr')
    await expect(page.locator('html')).toHaveAttribute('lang', lang)
    // no trial button anywhere while the setting is off
    await expect(page.getByTestId('pub-trial')).toHaveCount(0)
    await noSideScroll(page)
    if (w.mobile && w.width < 900) expect(await smallTargets(page)).toEqual([])
    await shot(page, `${p.id}-${lang}-${w.id}`)
  }
  // the pages called only the public settings address, without the session cookie
  expect([...new Set(asked)]).toEqual(['/api/public/site'])
  await ctx.close()
})

test('links between the pages, the language switch and the menu on a phone', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const page = await ctx.newPage()
  await page.goto('/site')
  // on a phone the pages are behind Menu, which says whether it is open
  await expect(page.getByTestId('pub-nav-pricing')).toBeHidden()
  await page.getByTestId('pub-menu').click()
  await expect(page.getByTestId('pub-menu')).toHaveAttribute('aria-expanded', 'true')
  await shot(page, 'menu-open-en-iphone')
  await page.getByTestId('pub-nav-pricing').click()
  await expect(page).toHaveURL(/\/site\/pricing$/)
  await expect(page.getByTestId('pub-nav-pricing')).toHaveAttribute('aria-current', 'page')
  // the language switch keeps the page and gives an address that can be shared
  await page.getByTestId('pub-menu').click()
  await page.getByTestId('pub-lang').click()
  await expect(page).toHaveURL(/\/site\/pricing\?lang=ar$/)
  await expect(page.locator('h1')).toHaveText('الأسعار')
  await page.getByTestId('pub-foot-questions').click()
  await expect(page).toHaveURL(/\/site\/questions\?lang=ar$/)
  await page.getByTestId('pub-foot-home').click()
  await expect(page).toHaveURL(/\/site\?lang=ar$/)
  await page.getByTestId('pub-menu').click()
  await page.getByTestId('pub-lang').click()
  await expect(page).toHaveURL(/\/site$/)
  // an address under /site that is no page says so, with the way home
  await page.goto('/site/nothing-here')
  await expect(page.getByTestId('pub-missing')).toBeVisible()
  await ctx.close()
})

test('Book a demo opens a mail to the address in the settings file; no trial button; placeholders are marked', async ({ page }) => {
  const settings = await (await page.request.get('/api/public/site')).json()
  expect(settings.trialSignup).toBe(false)
  expect(settings.pricesConfirmed).toBe(false)
  await page.goto('/site')
  const demo = page.getByTestId('pub-demo')
  await expect(demo).toHaveText('Book a demo')
  await expect(demo).toHaveAttribute('href', `mailto:${settings.contact.demoEmail}?subject=${encodeURIComponent(settings.contact.demoSubject.en)}`)
  await expect(page.getByTestId('pub-trial')).toHaveCount(0)
  await page.goto('/site?lang=ar')
  await expect(page.getByTestId('pub-demo')).toHaveText('احجز عرضاً توضيحياً')
  // pricing: the placeholder marker, monthly and yearly, and Group by quote only
  await page.goto('/site/pricing')
  await expect(page.getByTestId('pub-prices-tbc')).toContainText('Prices to be confirmed.')
  await expect(page.getByTestId('pub-price-starter')).toContainText(`AED ${settings.tiers[0].monthly}`)
  await page.getByTestId('pub-bill-yearly').click()
  await expect(page.getByTestId('pub-bill-yearly')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('pub-price-starter')).toContainText(`AED ${settings.tiers[0].yearly.toLocaleString('en-US')}`)
  await expect(page.getByTestId('pub-price-starter')).toContainText('a year')
  await expect(page.getByTestId('pub-price-group')).toHaveText('Quote only')
  await expect(page.getByTestId('pub-tier-group').getByTestId('pub-demo')).toHaveText('Ask for a quote')
  await shot(page, 'pricing-yearly-en-desktop')
  // questions: undecided answers carry To be confirmed
  await page.goto('/site/questions')
  await page.getByTestId('pub-q-data').locator('summary').click()
  await expect(page.getByTestId('pub-q-data').getByTestId('pub-tbc')).toBeVisible()
  // compliance: every source is an official page
  await page.goto('/site/compliance')
  const hrefs = await page.getByTestId('pub-source').evaluateAll(as => as.map(a => (a as HTMLAnchorElement).href))
  expect(hrefs.length).toBeGreaterThanOrEqual(7)
  for (const h of hrefs) expect(h).toMatch(/^https:\/\/(mof|tax)\.gov\.ae\//)
})

test('Sign in goes to the sign-in page, and "/" is still the sign-in page', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('login-email')).toBeVisible({ timeout: 20_000 })
  await expect(page).toHaveTitle('PROfix · Business ERP')
  await shot(page, 'root-still-sign-in')
  await page.goto('/site/tally?lang=ar')
  await page.getByTestId('pub-signin').click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByTestId('login-email')).toBeVisible({ timeout: 20_000 })
})

for (const who of ['layla', 'arjun', 'yousuf', 'aisha', 'mariam']) test(`signed in as ${who}: the app is as before, with no link to /site`, async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  expect(await page.locator('a[href^="/site"], a[href*="/site/"]').count()).toBe(0)
  // the public pages still open for someone signed in, and Sign in takes them back to the app
  await page.goto('/site')
  await expect(page.getByTestId('pub-page-home')).toBeVisible()
  await page.getByTestId('pub-signin').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
})
