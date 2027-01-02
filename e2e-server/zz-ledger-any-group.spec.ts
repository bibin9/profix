import { test, expect, type Page } from '@playwright/test'

/* Client, 29 Dec: changing a ledger's group lists every group, not only those of its nature. The nature follows the group, the
   form says so before Save, the statements follow, and what would break the books is refused. Each role, and a phone. */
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
type Acc = { code: string; name: string; type: string; groupId: string | null }
const get = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
const acc = async (page: Page, code: string) => (await get<Acc[]>(page, '/accounts')).find(a => a.code === code)!
const open = async (page: Page, code: string) => {
  await page.goto('/#/finance/accounts'); await page.getByTestId(`acc-${code}`).click()
  await expect(page.getByTestId('acc-edit-name')).toBeVisible()
  return page.locator('.drawer').last()
}
const save = async (page: Page) => { await page.getByTestId('acc-update').click(); await expect(page.locator('.toast').last()).toContainText('Account saved') }

test('finance: Discount Received lists every group, moves to an expense group and back; the profit and loss follows', async ({ page }) => {
  await signIn(page, 'arjun')
  const branch = (await get<{ id: string }[]>(page, '/branches'))[0]!.id
  const j = await page.request.post('/api/journals', { data: { date: new Date().toISOString().slice(0, 10), branchId: branch, narration: 'Discount', lines: [{ account: '6100', debit: '750' }, { account: '4400', credit: '750' }] } })
  expect(j.status(), await j.text()).toBe(200)
  const dr = await open(page, '4400')
  const sel = dr.getByTestId('acc-edit-group')
  const names = (await sel.locator('option').allInnerTexts()).map(x => x.trim())
  const own = await get<unknown[]>(page, '/account-groups')
  expect(names[0]).toBe('+ New group…'); expect(names.length).toBe(1 + 22 + own.length)
  for (const n of ['Fixed Assets', 'Bank Accounts', 'Sundry Debtors', 'Sundry Creditors', 'Capital Account', 'Sales Accounts', 'Purchase Accounts', 'Indirect Expenses']) expect(names).toContain(n)
  await sel.click(); await page.waitForTimeout(300)
  await shot(page, '1-all-groups-listed')
  await page.locator('[role=option], .ss-opt').filter({ hasText: 'New group' }).first().scrollIntoViewIfNeeded().catch(() => {}); await page.waitForTimeout(200)
  await shot(page, '1b-list-from-the-top')
  await page.keyboard.type('direct exp'); await page.waitForTimeout(300)
  await shot(page, '2-search-any-part-of-the-name')
  await page.keyboard.press('Escape')
  await dr.getByTestId('acc-edit-name').fill('Discounts from suppliers')
  await sel.selectOption('g-indirect-exp')
  await expect(dr.getByTestId('acc-edit-type')).toHaveValue('Expense')
  await expect(dr.getByTestId('acc-move-note')).toContainText('from Income to Expense')
  await shot(page, '3-nature-follows-the-group')
  await save(page)
  expect(await acc(page, '4400')).toMatchObject({ type: 'Expense', groupId: 'g-indirect-exp', name: 'Discounts from suppliers' })
  await page.reload(); await page.goto('/#/finance/accounts')
  await page.getByTestId('acc-4400').scrollIntoViewIfNeeded()
  await shot(page, '4-under-indirect-expenses')
  await page.goto('/#/finance/financial-statements/pnl'); await page.waitForTimeout(800)
  await shot(page, '5-profit-and-loss')
  const pl = await get<{ sections: { title: string; rows: { code: string }[] }[] }>(page, '/reports/profit-loss')
  expect(pl.sections.find(s => s.rows.some(r => r.code === '4400'))?.title).toBe('Expenses')
  const back = await open(page, '4400')
  await back.getByTestId('acc-edit-name').fill('Discount Received')
  await back.getByTestId('acc-edit-group').selectOption('g-indirect-inc')
  await save(page)
  expect(await acc(page, '4400')).toMatchObject({ type: 'Income', name: 'Discount Received' })
})

test('+ New group from the ledger: a popup over it, nothing typed is lost, the new group is chosen', async ({ page }) => {
  await signIn(page, 'arjun')
  const dr = await open(page, '6700')
  await dr.getByTestId('acc-edit-name').fill('Office and admin costs')
  await dr.getByTestId('acc-edit-group').selectOption('__new__')
  await page.getByTestId('acc-edit-group-new-name').fill('Deposits We Paid')
  await page.getByTestId('acc-edit-group-new-parent').selectOption('g-current-assets')
  await shot(page, '6-new-group-popup')
  await page.getByTestId('acc-edit-group-new-save').click()
  const g = (await expect.poll(async () => (await get<{ id: string; name: string }[]>(page, '/account-groups')).find(x => x.name === 'Deposits We Paid')?.id).toBeTruthy(), (await get<{ id: string; name: string }[]>(page, '/account-groups')).find(x => x.name === 'Deposits We Paid')!)
  await expect(dr.getByTestId('acc-edit-group')).toHaveValue(g.id)
  await expect(dr.getByTestId('acc-edit-name')).toHaveValue('Office and admin costs')
  await expect(dr.getByTestId('acc-edit-type')).toHaveValue('Asset')
  await save(page)
  expect(await acc(page, '6700')).toMatchObject({ type: 'Asset', groupId: g.id })
})

test('a bank, and a balance kept from documents: the reason is on the form and Save waits', async ({ page }) => {
  await signIn(page, 'layla')
  let dr = await open(page, '1200')
  await dr.getByTestId('acc-edit-group').selectOption('g-indirect-exp')
  await expect(dr.getByTestId('acc-move-block')).toContainText('holds a balance PROfixs keeps')
  await expect(dr.getByTestId('acc-update')).toBeDisabled()
  await shot(page, '7-customers-balance-refused')
  await dr.getByTestId('acc-edit-group').selectOption('g-debtors')
  await expect(dr.getByTestId('acc-update')).toBeEnabled()
  for (let k = 0; k < 4 && await page.locator('.drawer').count(); k++) await page.keyboard.press('Escape')
  dr = await open(page, '1110')
  await dr.getByTestId('acc-edit-group').selectOption('g-loans')
  await expect(dr.getByTestId('acc-move-block')).toContainText('bank or cash account')
  await expect(dr.getByTestId('acc-update')).toBeDisabled()
})

test('a group: any ledger can be brought in, and the group itself moves under any group with what is in it', async ({ page }) => {
  await signIn(page, 'layla')
  const mk = await page.request.post('/api/account-groups', { data: { name: 'Site Costs', parentId: 'g-indirect-exp' } }); const id = (await mk.json()).id
  await page.goto('/#/finance/accounts')
  await page.getByTestId('grp-Site Costs').getByRole('button', { name: 'Site Costs', exact: true }).click()
  const dr = page.locator('.drawer').last()
  const codes = await dr.getByTestId('grp-bring').locator('option').evaluateAll(o => o.map(x => (x as HTMLOptionElement).value))
  expect(codes).toContain('4100'); expect(codes).toContain('1500'); expect(codes).not.toContain('1200'); expect(codes).not.toContain('1110')
  await dr.getByTestId('grp-bring').selectOption('4100'); await dr.getByTestId('grp-bring-go').click()
  await expect(page.locator('.toast').last()).toContainText('Account moved.')
  expect(await acc(page, '4100')).toMatchObject({ type: 'Expense', groupId: id })
  await dr.getByTestId('grp-parent').selectOption('g-indirect-inc')
  await expect(dr.getByTestId('grp-move-note')).toContainText('from Expense to Income')
  await dr.getByTestId('grp-move-note').scrollIntoViewIfNeeded()
  await shot(page, '8-group-moves-with-its-accounts')
  await dr.getByTestId('grp-update').click()
  await expect(page.locator('.toast').last()).toContainText('Group saved')
  expect(await acc(page, '4100')).toMatchObject({ type: 'Income', groupId: id })
})

test('sales, warehouse and HR cannot move a ledger', async ({ page }) => {
  for (const who of ['aisha', 'yousuf', 'mariam']) {
    await signIn(page, who)
    await page.goto('/#/finance/accounts'); await page.waitForTimeout(500)
    await expect(page.getByTestId('acc-edit-group')).toHaveCount(0); await expect(page.getByTestId('acc-new')).toHaveCount(0)
    expect((await page.request.put('/api/accounts/6100', { data: { name: 'Rent', type: 'Asset', bank: false, active: true, version: 1, groupId: 'g-deposits' } })).status()).toBe(403)
    if (who === 'aisha') await shot(page, '9-sales-role')
    await page.context().clearCookies()
  }
})

test('phone: the list, the note and Save fit', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'arjun')
  const dr = await open(page, '4300')
  await dr.getByTestId('acc-edit-group').click(); await page.waitForTimeout(300)
  await shot(page, '10-phone-all-groups')
  await page.keyboard.press('Escape')
  await dr.getByTestId('acc-edit-group').selectOption('g-indirect-exp')
  await expect(dr.getByTestId('acc-move-note')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await shot(page, '11-phone-nature-follows')
})
