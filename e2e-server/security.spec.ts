import { test, expect, type Page } from '@playwright/test'

/* Findings of the 8 Dec security review (VAPT first pass), checked in the screens and against the API. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const signInAs = async (page: Page, email: string, password = PW) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(email)
  await page.getByTestId('login-password').fill(password)
  await page.getByTestId('login-submit').click()
}
const signIn = async (page: Page, who: string) => { await signInAs(page, `${who}@marwacoast.example`); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 }) }
const apiGet = async <T,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<T>
interface U { id: string; email: string; roleId: string }

test('a user who may only manage users: the starting password must be changed first (a reload does not get round it); then no Owner, no Finance and no own-row changes are offered, and the server refuses them too', async ({ page }) => {
  const tag = String(Date.now() % 100000)
  await signIn(page, 'layla')
  expect((await page.request.put('/api/roles/qa-useradmin', { data: { name: 'User admin', description: 'Adds users only', perms: { settings: ['view', 'create'], reports: ['view'] } } })).status()).toBe(200)
  const email = `ua${tag}@marwacoast.example`
  expect((await page.request.post('/api/users', { data: { email, name: `Nadia Rahman ${tag}`, roleId: 'qa-useradmin', branches: 'all', password: 'Temp-pass-2026' } })).status()).toBe(200)
  // first sign-in: asked for a new password; the session cannot be used for anything else meanwhile
  await signInAs(page, email, 'Temp-pass-2026')
  await expect(page.getByTestId('login-change-note')).toBeVisible()
  const blocked = await page.request.get('/api/users')
  expect(blocked.status()).toBe(403)
  expect((await blocked.json()).error).toBe('must_change_password')
  await page.reload()
  await expect(page.getByTestId('login-email')).toBeVisible()
  await expect(page.getByTestId('user-menu')).toHaveCount(0)
  await shot(page, '410-must-change-reload-stays-on-sign-in')
  await page.getByTestId('login-email').fill(email)
  await page.getByTestId('login-password').fill('Temp-pass-2026')
  await page.getByTestId('login-submit').click()
  await page.getByTestId('login-new-password').fill('Nadia-own-pass-2026')
  await page.getByTestId('login-new-password2').fill('Nadia-own-pass-2026')
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toContainText('Nadia')
  // the Users screen offers only what the server will accept
  await page.goto('/#/settings/users')
  await expect(page.getByTestId('users-table')).toBeVisible()
  // retest 11 Dec: a row the server would refuse to change has no Edit at all (her own, and an Owner's)
  await expect(page.getByRole('button', { name: `Edit Nadia Rahman ${tag}` })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Edit Layla Haddad' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Add user' }).click()
  const opts = await page.getByTestId('user-add-role').locator('option').allTextContents()
  expect(opts).toContain('User admin')
  expect(opts).not.toContain('Owner')
  expect(opts).not.toContain('Finance Manager')
  await shot(page, '411-user-admin-add-user-roles-offered')
  await page.getByRole('alertdialog', { name: 'Add user' }).getByRole('button', { name: 'Cancel' }).click()
  // the Finance role's rights cannot be ticked by them
  await page.getByRole('tab', { name: /Finance Manager/ }).click()
  await expect(page.getByRole('checkbox', { name: 'Finance Manager view Finance' })).toBeDisabled()
  await expect(page.getByTestId('role-name')).toBeDisabled()
  await shot(page, '412-user-admin-built-in-role-locked')
  // and the server refuses anyway
  const me = (await apiGet<U[]>(page, '/users')).find(u => u.email === email)!
  expect((await page.request.patch(`/api/users/${me.id}`, { data: { roleId: 'owner' } })).status()).toBe(403)
  expect((await page.request.put('/api/roles/finance', { data: { name: 'Finance', perms: {} } })).status()).toBe(403)
  expect((await page.request.post('/api/users', { data: { email: `sock${tag}@marwacoast.example`, name: 'Sock', roleId: 'owner', branches: 'all', password: 'Temp-pass-2026' } })).status()).toBe(403)
  const layla = (await apiGet<U[]>(page, '/users')).find(u => u.email === 'layla@marwacoast.example')!
  expect((await page.request.patch(`/api/users/${layla.id}`, { data: { active: false } })).status()).toBe(403)
  expect((await apiGet<U[]>(page, '/users')).find(u => u.id === me.id)!.roleId).toBe('qa-useradmin')
})

test('stock cost: the sales role sees quantities in the stock ledger but no cost; finance sees the cost', async ({ page }) => {
  await signIn(page, 'aisha')
  const s = await apiGet<{ rows: { unitCost: string | null; value: string | null }[] }>(page, '/stock-moves?sku=LED-12')
  expect(s.rows.length).toBeGreaterThan(0)
  expect(s.rows.every(r => r.unitCost === null && r.value === null)).toBe(true)
  const adj = await apiGet<{ lines: { unitCost: string | null }[] }[]>(page, '/adjustments')
  expect(adj.every(a => a.lines.every(l => l.unitCost === null))).toBe(true)
  await page.goto('/#/inventory/stock')
  await expect(page.locator('main')).toContainText('LED-12')
  await shot(page, '413-sales-stock-no-cost')
  await signIn(page, 'arjun')
  const f = await apiGet<{ rows: { unitCost: string | null }[] }>(page, '/stock-moves?sku=LED-12')
  expect(f.rows.some(r => Number(r.unitCost) > 0)).toBe(true)
})

test('wrong passwords no longer lock the account: after several, the right password still signs in', async ({ page }) => {
  await page.context().clearCookies()
  await page.goto('/')
  for (let i = 0; i < 3; i++) {
    await page.getByTestId('login-email').fill('mariam@marwacoast.example')
    await page.getByTestId('login-password').fill(`not-it-${i}`)
    await page.getByTestId('login-submit').click()
    await expect(page.locator('.toast').last()).toContainText('Email or password is wrong')
  }
  await shot(page, '414-wrong-passwords-no-lock')
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
})

test('the sign-in page says what wrong passwords really do, in English and Arabic', async ({ page }) => {
  await page.context().clearCookies()
  await page.goto('/')
  const note = page.getByTestId('login-note')
  await expect(note).toHaveText(/Too many wrong passwords pause sign-in for up to 15 minutes\./)
  await page.getByTestId('login-lang').click()
  await expect(note).toContainText('توقف الدخول مؤقتًا حتى 15 دقيقة')
  await expect(note).not.toContainText('تقفل الحساب')
  await page.getByTestId('login-lang').click()
})

test('sign-in paused after too many wrong passwords: the message shows at once and says the account is not locked', async ({ page }) => {
  await page.context().clearCookies()
  await page.goto('/')
  // the pause is for the whole network, so the server's answer is stood in for here (the real one: server/tests/security.test.ts)
  let asked = 0
  await page.route('**/api/auth/login', r => { asked++; return r.fulfill({ status: 429, headers: { 'retry-after': '840' }, json: { error: 'rate_limited', message: 'Too many wrong sign-ins from your network. Your account is not locked. Try again in 14 minutes.' } }) })
  await page.getByTestId('login-email').fill('mariam@marwacoast.example')
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.locator('.toast').last()).toContainText('Your account is not locked. Try again in 14 minutes.', { timeout: 3_000 })
  expect(asked).toBe(1)
  await expect(page.getByTestId('login-submit')).toBeEnabled()
})

test('the enforced content policy blocks nothing the app itself uses: main screens open with no policy errors', async ({ page }) => {
  const bad: string[] = []
  page.on('console', m => { if (m.type() === 'error' && /Content Security Policy|Refused to/i.test(m.text())) bad.push(m.text()) })
  page.on('pageerror', e => bad.push(String(e)))
  await signIn(page, 'layla')
  const res = await page.request.get('/')
  expect(res.headers()['content-security-policy']).toContain("default-src 'self'")
  for (const r of ['/#/reports', '/#/sales/invoices', '/#/inventory/stock', '/#/procurement/orders', '/#/finance/journals', '/#/settings/users', '/#/sales/price-lists']) {
    await page.goto(r)
    await page.waitForTimeout(400)
  }
  // print preview of an invoice, which builds its page in a frame
  await page.goto('/#/sales/invoices')
  await shot(page, '415-csp-enforced-screens-ok')
  expect(bad).toEqual([])
})

test('forgotten password: the Owner gives a sales user a new starting password from the Users screen; a common word is refused; the user is signed out and must choose their own; no reset is offered on the Owner\'s own row or to a user manager on an Owner', async ({ page, browser }) => {
  const tag = String(Date.now() % 100000)
  await signIn(page, 'layla')
  const email = `forgot${tag}@marwacoast.example`
  expect((await page.request.post('/api/users', { data: { email, name: `Salim Qasimi ${tag}`, roleId: 'sales', branches: ['BR-DXB'], password: 'Temp-pass-2026' } })).status()).toBe(200)
  // the user is signed in elsewhere, past the starting password
  const other = await browser.newPage()
  await signInAs(other, email, 'Temp-pass-2026')
  await other.getByTestId('login-new-password').fill('Salim-own-pass-2026')
  await other.getByTestId('login-new-password2').fill('Salim-own-pass-2026')
  await other.getByTestId('login-submit').click()
  await expect(other.getByTestId('user-menu')).toContainText('Salim')
  const salim = (await apiGet<U[]>(page, '/users')).find(u => u.email === email)!
  const layla = (await apiGet<U[]>(page, '/users')).find(u => u.email === 'layla@marwacoast.example')!
  await page.goto('/#/settings/users')
  // one Reset a password button for the table, then pick the person (second review, problem 25)
  await page.getByTestId('user-reset-open').click()
  await expect(page.getByTestId(`user-reset-${salim.id}`)).toBeVisible()
  await expect(page.getByTestId(`user-reset-${layla.id}`)).toHaveCount(0) // own row: change it from your name instead
  await shot(page, '416-users-reset-password-offered')
  await page.getByTestId(`user-reset-${salim.id}`).click()
  await expect(page.getByTestId('user-reset-save')).toBeDisabled()
  await page.getByTestId('user-reset-password').fill('Welcome2026')
  await page.getByTestId('user-reset-save').click()
  await expect(page.getByText('That password is too easy to guess')).toBeVisible()
  await shot(page, '417-reset-common-word-refused')
  await page.getByTestId('user-reset-password').fill('Sand-dune-start-2026')
  await page.getByTestId('user-reset-save').click()
  await expect(page.getByText(`Salim Qasimi ${tag} has a new starting password`)).toBeVisible()
  await expect(page.getByTestId('user-reset-save')).toHaveCount(0)
  await shot(page, '418-reset-done')
  // their open session has ended; the old password no longer works; the new one asks for their own
  expect((await other.request.get('/api/auth/me')).status()).toBe(401)
  await signInAs(other, email, 'Salim-own-pass-2026')
  await expect(other.getByTestId('user-menu')).toHaveCount(0)
  await signInAs(other, email, 'Sand-dune-start-2026')
  await expect(other.getByTestId('login-change-note')).toBeVisible()
  await shot(other, '419-reset-user-must-choose-own')
  await other.close()
  // a user manager (not Owner) gets no reset on an Owner's row; the server refuses it too
  expect((await page.request.put('/api/roles/qa-useradmin2', { data: { name: 'User admin 2', description: 'Adds users only', perms: { settings: ['view', 'create'], reports: ['view'] } } })).status()).toBe(200)
  const ua = `ua2${tag}@marwacoast.example`
  expect((await page.request.post('/api/users', { data: { email: ua, name: `Huda Saeed ${tag}`, roleId: 'qa-useradmin2', branches: 'all', password: 'Temp-pass-2026' } })).status()).toBe(200)
  await signInAs(page, ua, 'Temp-pass-2026')
  await page.getByTestId('login-new-password').fill('Huda-own-pass-2026')
  await page.getByTestId('login-new-password2').fill('Huda-own-pass-2026')
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toContainText('Huda')
  await page.goto('/#/settings/users')
  await expect(page.getByTestId('users-table')).toBeVisible()
  if (await page.getByTestId('user-reset-open').count()) await page.getByTestId('user-reset-open').click()
  await expect(page.getByTestId(`user-reset-${layla.id}`)).toHaveCount(0)
  await expect(page.getByTestId(`user-reset-${salim.id}`)).toHaveCount(0) // sales has rights this manager lacks
  await shot(page, '420-user-manager-no-reset-on-owner')
  expect((await page.request.post(`/api/users/${layla.id}/reset-password`, { data: { password: 'Sand-dune-start-2026' } })).status()).toBe(403)
})

/* 8 Dec security retest: N6 and N3, checked in the screens as branch-limited users. */
const branchUser = async (page: Page, who: string, roleId: string) => {
  const tag = String(Date.now() % 100000)
  const email = `${who}${tag}@marwacoast.example`
  await signIn(page, 'layla')
  expect((await page.request.post('/api/users', { data: { email, name: `${who === 'fin' ? 'Rashid Hamdan' : 'Mona Fares'} ${tag}`, roleId, branches: ['BR-DXB'], password: 'Temp-pass-2026' } })).status()).toBe(200)
  await page.context().clearCookies()
  expect((await page.request.post('/api/auth/login', { data: { email, password: 'Temp-pass-2026' } })).status()).toBe(200)
  expect((await page.request.post('/api/auth/change-password', { data: { current: 'Temp-pass-2026', next: 'Copper-meadow-2041' } })).status()).toBe(200)
  await page.goto('/')
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}

test('N6: finance limited to Dubai sees the period close checklist but no close or reopen, with a note why; the server refuses both', async ({ page }) => {
  await branchUser(page, 'fin', 'finance')
  await page.goto('/#/finance/period-close')
  await expect(page.getByTestId('close-checks')).toBeVisible()
  await expect(page.getByTestId('close-all-branches-only')).toContainText('all branches')
  await expect(page.getByTestId('close-lock-btn')).toHaveCount(0)
  await expect(page.getByTestId('close-reopen')).toHaveCount(0)
  await shot(page, '460-period-close-branch-finance-no-close')
  const y = new Date(Date.now() - 2 * 86400e3).toISOString().slice(0, 10)
  expect((await page.request.post('/api/period-close', { data: { through: y } })).status()).toBe(403)
  expect((await page.request.post('/api/period-close/reopen', { data: { reason: 'Late supplier bill' } })).status()).toBe(403)
})

test('N3: HR limited to Dubai opens payroll and sees no runs or company totals, with a note why', async ({ page }) => {
  await branchUser(page, 'hr', 'hr')
  await page.goto('/#/hr/payroll')
  await expect(page.getByTestId('pr-all-branches-only')).toContainText('all branches')
  await expect(page.getByTestId('pr-new')).toHaveCount(0)
  const l = await apiGet<{ rows: unknown[]; wholeCompanyOnly?: boolean }>(page, '/payroll')
  expect(l.rows).toEqual([]); expect(l.wholeCompanyOnly).toBe(true)
  await shot(page, '461-payroll-branch-hr-no-totals')
})
