import { test, expect, type Page } from '@playwright/test'

/* Codex audit open item (14 Dec): the branch picker remembered the last branch per browser, so the Owner signing in
   after the Sharjah storekeeper started in Sharjah. In the offline demo each user now gets back their own branch. */
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signOut = async (page: Page) => { await page.getByTestId('user-menu').click(); await page.getByTestId('sign-out-top').click() }

test('sign-in: each demo user starts in their own last branch, not the previous person\'s', async ({ page }, info) => {
  await page.addLocatorHandler(page.getByTestId('industry-pick'), async () => { await page.getByTestId('industry-continue').click() })
  await page.addLocatorHandler(page.getByRole('button', { name: 'Skip tour' }), async () => { await page.getByRole('button', { name: 'Skip tour' }).click() })
  await page.goto('/')
  await page.getByTestId('login-owner').click()
  const sel = page.getByTestId('branch-select')
  const pick = await sel.locator('option').evaluateAll(os => os.map(o => (o as HTMLOptionElement).value).find(v => v !== 'all' && v !== 'BR-SHJ'))!
  await sel.selectOption(pick!)
  await signOut(page)
  await page.getByTestId('login-warehouse').click()
  await expect(page.getByTestId('branch-fixed').or(sel)).toContainText('Sharjah')
  await signOut(page)
  await page.getByTestId('login-owner').click()
  await expect(sel).toHaveValue(pick!)
  await shot(page, `codex-branch-owner-own-branch-${info.project.name}`)
})
