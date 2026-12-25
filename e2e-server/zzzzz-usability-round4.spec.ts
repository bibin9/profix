import { test, expect, type Page } from '@playwright/test'
import { switchToFourMenus } from './menu-view'

/* Usability audit, round 4 (9 Dec, server build): a calmer top bar (menu layout and light/dark mode move into the
   account menu; language, notifications, recent, Quick Actions and Quick Create stay) and plain menu names with the
   short form after them. Read-only: it changes display settings only and puts them back. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}

test('UX-018: the top bar keeps the daily buttons; menu layout and dark mode are in the account menu and still work', async ({ page }) => {
  await signIn(page, 'layla')
  // kept in the bar
  for (const id of ['notif-btn', 'lang-toggle', 'quick-actions', 'user-menu']) await expect(page.getByTestId(id)).toBeVisible()
  // Quick Create left the corner on the user's request (9 Dec); its choices are under Transactions › Start new
  await expect(page.getByTestId('quick-create')).toHaveCount(0)
  // moved out of the bar
  await expect(page.getByTestId('layout-toggle')).toHaveCount(0)
  await expect(page.getByTestId('dark-toggle')).toHaveCount(0)
  await shot(page, 'r4-01-calmer-top-bar')
  // the account menu has a Display part with both
  await page.getByTestId('user-menu').click()
  await expect(page.getByTestId('layout-toggle')).toBeVisible()
  await expect(page.getByTestId('dark-toggle')).toHaveText(/Dark mode/)
  await shot(page, 'r4-02-account-menu-display')
  await page.getByTestId('dark-toggle').click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await page.getByTestId('user-menu').click()
  await expect(page.getByTestId('dark-toggle')).toHaveText(/Light mode/)
  await expect(page.getByTestId('dark-toggle')).toHaveAttribute('aria-checked', 'true')
  await page.getByTestId('dark-toggle').click()
  await expect(page.locator('html')).not.toHaveClass(/dark/)
  // menu layout: to the left and back
  const wasTop = await page.locator('nav.topnav').count()
  await page.getByTestId('user-menu').click(); await page.getByTestId('layout-toggle').click()
  await expect(page.locator(wasTop ? 'nav.sidebar' : 'nav.topnav')).toBeVisible()
  await page.getByTestId('user-menu').click(); await page.getByTestId('layout-toggle').click()
  await expect(page.locator(wasTop ? 'nav.topnav' : 'nav.sidebar')).toBeVisible()
  // the layout is kept with the account a moment later: wait for it, or the next test signs in to the menu on the left
  await expect.poll(async () => (await (await page.request.get('/api/me/settings')).json()).display?.navLayout).toBe(wasTop ? 'top' : 'sidebar')
})

test('UX-009: menus and page titles say the plain name first, with the short form after; Arabic still translates them', async ({ page }) => {
  await signIn(page, 'layla')
  const titles: [string, string][] = [
    ['#/procurement/receipts', 'Goods Receipts (GRN)'],
    ['#/procurement/rfqs', 'Supplier Quotes (RFQ)'],
    ['#/procurement/lcs', 'Letters of Credit (LC) & Trust Receipts'],
    ['#/finance/cheques', 'Post-Dated Cheques (PDC)'],
  ]
  for (const [url, name] of titles) {
    await page.goto(`/${url}`)
    await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
  }
  await shot(page, 'r4-03-pdc-plain-title')
  // the Transactions menu: every name stays inside the menu, long plain names wrap
  await switchToFourMenus(page) // the areas are in the four-menu Transactions (every-module menus are the default since 13 Dec)
  await page.getByTestId('topnav-transactions').click()
  if (await page.getByTestId('tnav-finance').getAttribute('aria-expanded') !== 'true') await page.getByTestId('tnav-finance').click()
  await expect(page.getByTestId('tnav-finance')).toHaveAttribute('aria-expanded', 'true')
  const spill = await page.locator('.tn-menu').evaluate(m => { const r = m.getBoundingClientRect(); return [...m.querySelectorAll('button')].filter(b => b.getBoundingClientRect().width > 0 && b.scrollWidth > b.clientWidth + 1 || b.getBoundingClientRect().right > r.right + 1).map(b => b.textContent) })
  expect(spill).toEqual([])
  await shot(page, 'r4-05-transactions-menu-fits')
  await page.keyboard.press('Escape')
  // the Quick Actions panel finds a screen by its plain words
  await page.getByTestId('quick-actions').click()
  await page.keyboard.type('letter of credit')
  await expect(page.getByText('Letter of Credit (LC)', { exact: true }).first()).toBeVisible()
  await shot(page, 'r4-04-find-by-plain-words')
  await page.keyboard.press('Escape')
  // Arabic: the renamed screens keep their Arabic names
  await page.goto('/#/procurement/receipts')
  await page.getByTestId('lang-toggle').click()
  await expect(page.getByRole('heading', { name: 'استلام البضائع', level: 1 })).toBeVisible()
  await page.getByTestId('lang-toggle').click()
  await expect(page.getByRole('heading', { name: 'Goods Receipts (GRN)', level: 1 })).toBeVisible()
})
