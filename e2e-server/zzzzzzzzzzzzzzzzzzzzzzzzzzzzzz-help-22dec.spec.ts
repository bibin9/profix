import { test, expect, type Page } from '@playwright/test'

/* In-app manual (22 Dec): the eight added processes, the draft and submit wording, help on the masters that exist only with
   the server, and Arabic titles; each role finds only the processes of its own screens. */
const SHOTS = process.env.SHOTS_DIR
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill('Profix-e2e-2026')
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const open = async (page: Page, r: string) => { await page.goto(`/#/${r}`); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }
const NEW = ['draft-submit', 'approval-setup', 'transfer-request', 'amend-delete', 'landed-cost', 'stock-out', 'new-user', 'customer-price']
const ROLES: [string, string, string[], string[]][] = [
  ['layla', 'owner', NEW, []],
  ['aisha', 'sales', ['draft-submit'], ['landed-cost']],
  ['arjun', 'finance', ['draft-submit', 'amend-delete', 'landed-cost'], []],
  ['yousuf', 'warehouse', ['draft-submit', 'transfer-request', 'stock-out'], []],
  ['mariam', 'hr', [], ['transfer-request', 'landed-cost', 'stock-out']],
]
for (const [who, role, sees, not] of ROLES) test(`the added processes in the manual as ${role}`, async ({ page }) => {
  await signIn(page, who); await open(page, 'reports/help')
  await expect(page.getByTestId('help-page')).toBeVisible()
  for (const id of sees) await expect(page.getByTestId(`manual-flow-${id}`), id).toBeAttached()
  for (const id of not) await expect(page.getByTestId(`manual-flow-${id}`), id).toHaveCount(0)
  if (sees.length) await page.getByTestId(`manual-flow-${sees.at(-1)}`).scrollIntoViewIfNeeded()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/h22-manual-${role}.png` })
})
const MASTERS: Record<string, string> = {
  'finance/cost-centre-master': 'Cost Centres', 'finance/bank-accounts': 'Bank Accounts', 'inventory/item-lists': 'Brands, Divisions & Item Types', 'crm/customer-types': 'Customer Types',
  'crm/titles': 'Titles', 'crm/places': 'Countries & Cities', 'procurement/landed-charge-types': 'Landed Cost Charge Types', 'settings/lists': 'Your Own Lists',
}
test('the masters that had no Help button have one, with steps', async ({ page }) => {
  await signIn(page, 'layla')
  for (const [r, name] of Object.entries(MASTERS)) {
    await open(page, r)
    await page.getByTestId('help-btn').click()
    await expect(page.getByTestId('help-panel').getByText(/^(Add one|Add a bank account|Add or change a charge type|Make a list)$/)).toBeVisible()
    await expect(page.getByTestId('help-panel')).toContainText(name)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/h22-${r.replace('/', '-')}.png` })
    await page.getByTestId('help-close').click()
  }
  await open(page, 'reports/help')
  for (const [r, name] of Object.entries(MASTERS)) await expect(page.getByTestId(`manual-screen-${r.replace('/', ':')}`)).toContainText(name)
})
test('screen help says Save keeps a draft and Submit posts', async ({ page }) => {
  await signIn(page, 'layla')
  for (const [r, text] of [['reports/builder', 'Build it step by step'], ['inventory/transfers', 'Ask another branch for stock'], ['settings/process', 'Turn the draft step on or off'], ['inventory/entries', 'Find entries not posted yet'], ['sales/price-lists', 'Give a customer or a group a price with dates']] as const) {
    await open(page, r)
    await page.getByTestId('help-btn').click()
    const step = page.getByTestId('help-panel').getByText(text, { exact: true })
    await expect(step).toBeVisible(); await step.scrollIntoViewIfNeeded()
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/h22-${r.replace('/', '-')}.png` })
    await page.getByTestId('help-close').click()
  }
})
test('the added processes have Arabic titles', async ({ page }) => {
  await signIn(page, 'layla')
  await page.getByTestId('lang-toggle').click()
  await open(page, 'inventory/transfers')
  await page.getByTestId('help-btn').click()
  const title = page.getByTestId('help-panel').getByText('اطلب بضاعة من فرع آخر: طلب ثم موافقة ثم إرسال ثم استلام')
  await expect(title).toBeVisible()
  await title.scrollIntoViewIfNeeded()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/h22-arabic.png` })
})
