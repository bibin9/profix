import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* Round five combined regression (14 Dec): UI gap audit of the screens the four changes touch, as the roles involved,
   on a laptop and on a phone. The gap it found: a currency added from a "+ New currency" popup on a document, a
   customer or supplier, or a bank account was saved with code and name only, so a 3-decimal currency such as JOD got 2
   decimal places. Every one of those popups now has the currency master's fields (symbol, decimal places), and the
   decimal places follow the ISO code until changed by hand. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
type Row = Record<string, any>
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<Row>
const dr = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const cur = async (page: Page, code: string) => ((await get(page, '/currencies')).currencies as Row[]).find(c => c.code === code)

test.afterEach(() => forgetBranches())
test.describe.configure({ mode: 'serial' })

for (const [device, viewport] of [['laptop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test.describe(device, () => {
    test.use({ viewport })
    const sfx = device === 'phone' ? 'p' : 'd'
    // a different unused code per device, so both runs add a new one
    const codes = device === 'phone' ? { master: 'TND', party: 'LYD', bank: 'IQD' } : { master: 'JOD', party: 'BND', bank: 'MUR' }

    test(`${device}: Finance adds a currency on the master: the popup has every master field and JOD-type codes get 3 decimals`, async ({ page }) => {
      await signIn(page, 'arjun')
      await page.goto('/#/finance/currencies')
      await page.getByTestId('cur-new').click()
      await page.getByTestId('cur-new-code').fill(codes.master)
      // the ISO code sets the decimal places (3 for JOD and TND) until they are changed by hand
      await expect(page.getByTestId('cur-new-decimals')).toHaveValue('3')
      await page.getByTestId('cur-new-name').fill(`Audit ${codes.master}`)
      await page.getByTestId('cur-new-symbol').fill('د')
      await shot(page, `r5-${sfx}01-currency-master-new-popup`)
      await page.getByTestId('cur-new-save').click()
      await expect(toast(page)).toContainText(`(${codes.master}) added to currencies`)
      const c = await cur(page, codes.master)
      expect(c?.decimals).toBe(3); expect(c?.symbol).toBe('د')
      await shot(page, `r5-${sfx}02-currency-master-added`)
    })

    test(`${device}: Owner adds a currency from a new supplier's Billing currency: same fields, stays on the form, new one picked`, async ({ page }) => {
      await signIn(page, 'layla')
      await page.goto('/#/masters/suppliers')
      await page.getByRole('button', { name: /New supplier/ }).first().click()
      const name = `Round5 Supplier ${sfx} ${String(Date.now()).slice(-5)}`
      await dr(page).getByTestId('party-name').fill(name)
      await dr(page).getByTestId('party-jump-finance').click()
      await dr(page).getByTestId('party-currency').selectOption('__new__')
      await expect(page.getByTestId('party-currency-new-symbol')).toBeVisible()
      await expect(page.getByTestId('party-currency-new-decimals')).toBeVisible()
      await page.getByTestId('party-currency-new-code').fill(codes.party)
      await page.getByTestId('party-currency-new-name').fill(`Audit ${codes.party}`)
      await page.getByTestId('party-currency-new-decimals').selectOption('2')
      await shot(page, `r5-${sfx}03-supplier-currency-new-popup`)
      await page.getByTestId('party-currency-new-save').click()
      await expect(toast(page)).toContainText(`(${codes.party}) added to currencies`)
      // the new currency is picked, and nothing typed on the supplier is lost
      await expect(dr(page).getByTestId('party-currency')).toHaveValue(codes.party)
      await dr(page).getByTestId('party-jump-basic').click()
      await expect(dr(page).getByTestId('party-name')).toHaveValue(name)
      await shot(page, `r5-${sfx}04-supplier-form-kept-after-new-currency`)
      expect((await cur(page, codes.party))?.decimals).toBe(2)
    })

    test(`${device}: Finance adds a currency from a new bank account: the popup asks for decimal places too`, async ({ page }) => {
      await signIn(page, 'arjun')
      await page.goto('/#/finance/bank-accounts')
      await page.getByTestId('bank-new').click()
      await page.getByTestId('bank-name').fill('Round5 Bank')
      await page.getByTestId('bank-currency').selectOption('__new__')
      await page.getByTestId('bank-currency-new-code').fill(codes.bank)
      await expect(page.getByTestId('bank-currency-new-decimals')).toBeVisible()
      // IQD has 3 by ISO; MUR has 2
      await expect(page.getByTestId('bank-currency-new-decimals')).toHaveValue(codes.bank === 'IQD' ? '3' : '2')
      await page.getByTestId('bank-currency-new-name').fill(`Audit ${codes.bank}`)
      await shot(page, `r5-${sfx}05-bank-currency-new-popup`)
      await page.getByTestId('bank-currency-new-save').click()
      await expect(page.getByTestId('bank-currency')).toHaveValue(codes.bank)
      await expect(page.getByTestId('bank-name')).toHaveValue('Round5 Bank')
      expect((await cur(page, codes.bank))?.decimals).toBe(codes.bank === 'IQD' ? 3 : 2)
      await shot(page, `r5-${sfx}06-bank-form-kept-new-currency-picked`)
    })

    test(`${device}: Sales may not add currencies: no "+ New currency" on the master or on a customer`, async ({ page }) => {
      await signIn(page, 'aisha')
      await page.goto('/#/finance/currencies')
      await expect(page.getByTestId('cur-new')).toHaveCount(0)
      await page.goto('/#/masters/customers')
      await page.getByRole('button', { name: /New customer/ }).first().click()
      await dr(page).getByTestId('party-jump-finance').click()
      await expect(dr(page).getByTestId('party-currency').locator('option[value="__new__"]')).toHaveCount(0)
      await shot(page, `r5-${sfx}07-sales-customer-currency-no-new`)
    })

    test(`${device}: each person starts in their own last branch; the storekeeper only ever sees Sharjah`, async ({ page }) => {
      await signIn(page, 'layla')
      const list = (await get(page, '/branches')) as unknown as Row[]
      const rows = Array.isArray(list) ? list : (list as Row).rows
      const abu = rows.find((b: Row) => /Abu Dhabi/i.test(b.name))!
      const sel = page.getByTestId('branch-select')
      if (!(await sel.isVisible())) await page.getByTestId('user-menu').click()
      await sel.selectOption(abu.id)
      await expect.poll(async () => (await get(page, '/auth/me')).user.lastBranch).toBe(abu.id)
      await page.context().clearCookies()
      await signIn(page, 'yousuf')
      await expect(page.getByTestId('branch-fixed').or(page.getByTestId('branch-select'))).toContainText(/Sharjah/)
      await shot(page, `r5-${sfx}08-storekeeper-sharjah-only`)
      await page.context().clearCookies()
      await signIn(page, 'layla')
      if (!(await sel.isVisible())) await page.getByTestId('user-menu').click()
      await expect(sel).toHaveValue(abu.id)
      await shot(page, `r5-${sfx}09-owner-back-in-own-branch`)
    })
  })
}
