import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { PW, ready, shot, signIn } from './acceptance-helpers'

/* Sign-in on large books (25 Dec): when the ledger takes long, the menus open with the small lists and the page says the books
   are on their way; Home follows by itself. Signing out meanwhile leaves nothing of one person's books for the next. */
test.use({ actionTimeout: 8_000 })
test.beforeEach(() => forgetBranches())
/** The ledger answers after ms, or when let go. */
const slowLedger = async (page: Page) => {
  let go = () => {}
  const wait = new Promise<void>(r => { go = r })
  await page.route(/\/api\/gl\?/, async r => { await wait; await r.continue().catch(() => undefined) })
  return go
}
const waiting = (page: Page) => page.getByText('Loading your books…').first()

for (const who of ['layla', 'arjun']) test(`${who}: the menus open while the ledger is still on its way, and Home follows`, async ({ page }) => {
  const go = await slowLedger(page)
  await signIn(page, who)
  await expect(waiting(page)).toBeVisible(); await shot(page, `sign-in-${who}-menus-first`)
  await page.goto('/#/finance/trial-balance'); await expect(waiting(page)).toBeVisible() // no figure shows before the books are in
  go()
  await expect(waiting(page)).toHaveCount(0)
  await expect(page.getByText(/^Total/).locator('visible=true').first()).toBeVisible(); await shot(page, `sign-in-${who}-books-in`)
})

test('small books open whole, as before: Sales never sees the waiting page', async ({ page }) => {
  await signIn(page, 'aisha')
  await expect(waiting(page)).toHaveCount(0)
})

test('signed out while the books are on their way: no message, and the next person gets only their own', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  const go = await slowLedger(page)
  await signIn(page, 'layla'); await expect(waiting(page)).toBeVisible()
  await page.getByTestId('user-menu').click(); await page.getByTestId(/sign-?out|logout/).first().click()
  await expect(page.getByTestId('login-email')).toBeVisible()
  go(); await page.waitForTimeout(1500)
  await expect(page.getByText(/session ended/)).toHaveCount(0)
  await page.getByTestId('login-email').fill('mariam@marwacoast.example'); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click(); await ready(page)
  await page.goto('/#/finance/trial-balance'); await expect(page.getByText('No access').first()).toBeVisible(); await shot(page, 'sign-in-next-person')
  expect(errors).toEqual([])
})

test('the ledger cannot be read: the menus stay and the page offers to try again', async ({ page }) => {
  await page.route(/\/api\/gl\?/, async r => { await new Promise(d => setTimeout(d, 3500)); await r.abort() })
  await signIn(page, 'layla')
  await expect(page.getByRole('button', { name: /Try again/ }).first()).toBeVisible({ timeout: 15_000 }); await shot(page, 'sign-in-try-again')
  await page.unroute(/\/api\/gl\?/); await page.getByRole('button', { name: /Try again/ }).first().click()
  await expect(waiting(page)).toHaveCount(0); await expect(page.getByRole('button', { name: /Try again/ })).toHaveCount(0)
})
