import { test, expect, type Page } from '@playwright/test'

/* Chart of Accounts: a new ledger account's code comes from the group and sub-group it goes under. Nobody types it in;
   the server gives the next free code of the group on save. Existing accounts keep their codes. Each role, and a phone. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const closeAll = async (page: Page) => { for (let k = 0; k < 5 && await page.locator('.drawer').count(); k++) await page.keyboard.press('Escape') }
type Acc = { code: string; name: string; type: string; groupId: string | null }
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const apiPost = async <T,>(page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<T> }
const toastCode = async (page: Page) => { await expect(page.locator('.toast').last()).toContainText(/Account \d+ created/); return (await page.locator('.toast').last().innerText()).match(/Account (\d+) created/)![1]! }
const T = String(Date.now()).slice(-5)
let before: string[] = []

test('finance: new account under a group and its sub-group gets its code automatically; the field cannot be typed in', async ({ page }) => {
  await signIn(page, 'arjun')
  before = (await apiGet<Acc[]>(page, '/accounts')).map(a => `${a.code}:${a.name}`)
  const g = await apiPost<{ id: string }>(page, '/account-groups', { name: `Vehicle Running ${T}`, parentId: 'g-indirect-exp' })
  const sub = await apiPost<{ id: string }>(page, '/account-groups', { name: `Fuel & Tolls ${T}`, parentId: g.id })
  const used = new Set((await apiGet<Acc[]>(page, '/accounts')).map(a => a.code))
  await page.goto('/#/finance/accounts')
  await page.getByTestId('acc-new').click()
  const dr = page.locator('.drawer').last()
  const code = dr.getByTestId('acc-code')
  await expect(code).toHaveAttribute('readonly', '')
  // Indirect Expenses by default: the next code after its highest
  const first = await code.inputValue()
  expect(first).toMatch(/^6\d{3}$/); expect(used.has(first)).toBe(false)
  await expect(dr).toContainText('Automatic from the group: next after')
  // pick the empty sub-group: it carries on from the groups above it
  await dr.getByTestId('acc-group').selectOption(sub.id)
  const subCode = await code.inputValue()
  expect(used.has(subCode)).toBe(false)
  // typing into the code does nothing
  await code.click({ force: true }); await page.keyboard.type('9999')
  await expect(code).toHaveValue(subCode)
  await dr.getByTestId('acc-name').fill(`Fuel ${T}`)
  await shot(page, '700-ledger-code-new-account-sub-group')
  await dr.getByTestId('acc-save').click()
  const c1 = await toastCode(page)
  expect(c1).toBe(subCode)
  const a1 = (await apiGet<Acc[]>(page, '/accounts')).find(a => a.code === c1)!
  expect(a1).toMatchObject({ name: `Fuel ${T}`, type: 'Expense', groupId: sub.id })
  await closeAll(page)
  // the "+ Account" button on the sub-group's row: the next code in that sub-group
  await page.goto('/#/finance/accounts')
  await page.getByTestId(`grp-acc-Fuel & Tolls ${T}`).click()
  const dr2 = page.locator('.drawer').last()
  const next = await dr2.getByTestId('acc-code').inputValue()
  expect(Number(next)).toBe(Number(c1) + (Number(c1) % 10 === 0 ? 10 : 1))
  await expect(dr2).toContainText(`next after ${c1} in Fuel & Tolls ${T}`)
  await dr2.getByTestId('acc-name').fill(`Salik Tolls ${T}`)
  await shot(page, '701-ledger-code-next-in-sub-group')
  await dr2.getByTestId('acc-save').click()
  expect(await toastCode(page)).toBe(next)
  await closeAll(page)
  await expect(page.getByTestId(`acc-${c1}`)).toBeVisible()
  await expect(page.getByTestId(`acc-${next}`)).toBeVisible()
  await page.getByTestId(`acc-${next}`).scrollIntoViewIfNeeded()
  await shot(page, '702-ledger-code-tree-after')
})

test('finance: a main group (Bank Accounts) and a group of another nature; a new account from a journal line picker', async ({ page }) => {
  await signIn(page, 'arjun')
  await page.goto('/#/finance/accounts')
  await page.getByTestId('acc-new').click()
  const dr = page.locator('.drawer').last()
  await dr.getByTestId('acc-group').selectOption('g-sales')
  expect(await dr.getByTestId('acc-code').inputValue()).toMatch(/^4\d{3}$/)
  await dr.getByTestId('acc-group').selectOption('g-bank')
  const bank = await dr.getByTestId('acc-code').inputValue()
  expect(bank).toMatch(/^11\d{2}$/)
  await shot(page, '703-ledger-code-main-group-bank')
  await closeAll(page)
  // from a journal line: "+ New account…" opens the same panel, and the new account is picked on the line
  await page.goto('/#/finance/journal')
  await page.getByTestId('journal-new').click()
  await page.getByRole('combobox', { name: 'Account line 1' }).selectOption('__new__')
  const q = page.locator('.drawer').last()
  await expect(q).toContainText('New ledger account')
  const qc = await q.getByTestId('acc-code').inputValue()
  expect(qc).toMatch(/^\d{4}$/)
  await q.getByTestId('acc-name').fill(`Staff Welfare ${T}`)
  await shot(page, '704-ledger-code-from-journal-line')
  await q.getByTestId('acc-save').click()
  const got = await toastCode(page)
  expect(got).toBe(qc)
  await expect(page.getByRole('combobox', { name: 'Account line 1' })).toHaveValue(got)
  await shot(page, '705-ledger-code-picked-on-journal')
  await closeAll(page)
})

test('owner can add one too; existing accounts keep their codes', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/finance/accounts')
  await page.getByTestId('acc-new').click()
  const dr = page.locator('.drawer').last()
  await dr.getByTestId('acc-group').selectOption('g-indirect-inc')
  const c = await dr.getByTestId('acc-code').inputValue()
  await dr.getByTestId('acc-name').fill(`Scrap Sales ${T}`)
  await shot(page, '706-ledger-code-owner')
  await dr.getByTestId('acc-save').click()
  expect(await toastCode(page)).toBe(c)
  const after = (await apiGet<Acc[]>(page, '/accounts')).map(a => `${a.code}:${a.name}`)
  for (const x of before) expect(after, x).toContain(x)
})

test('sales, warehouse and HR: no New account button', async ({ page }) => {
  for (const [who, n] of [['aisha', '707-ledger-code-sales'], ['yousuf', '708-ledger-code-warehouse'], ['mariam', '709-ledger-code-hr']] as const) {
    await signIn(page, who)
    await page.goto('/#/finance/accounts')
    await page.waitForTimeout(400)
    await expect(page.getByTestId('acc-new')).toHaveCount(0)
    await shot(page, n)
    expect((await page.request.post('/api/accounts', { data: { name: 'Nope', type: 'Expense', groupId: 'g-indirect-exp' } })).status()).toBe(403)
    await page.context().clearCookies()
  }
})

test('phone: the new account panel fits and the code comes from the group', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'arjun')
  await page.goto('/#/finance/accounts')
  await page.getByTestId('acc-new').click()
  const dr = page.locator('.drawer').last()
  await expect(dr.getByTestId('acc-code')).toHaveValue(/^\d{4}$/)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await shot(page, '710-ledger-code-phone')
})
