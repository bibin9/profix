import { test, expect, type Locator, type Page } from '@playwright/test'

/* Combined regression, 9 Dec: the gaps its UI audit found, fixed.
   G1/G2: "+ New branch" on every branch list in a form the Owner fills (amortisation, recurring profile, customer advance,
   opening balances, job opening); Finance, who may not add branches, gets none. G4: "+ New account" on an expense claim
   line for a role that may add accounts; HR gets none. G5: "+ New employee" on leave and claims opens a popup over the
   form. G6: a master's own New form has Cancel beside Save; "+ New" popups do not. F3: quick reloads no longer sign out. */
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
const okToast = async (page: Page, text: string | RegExp) => { const t = page.locator('.toast').last(); await expect(t).toContainText(text); await expect(t).not.toHaveClass(/err/) }
const hasNew = (sel: Locator, label: string) => expect(sel.locator('option', { hasText: `+ New ${label}…` })).toHaveCount(1)
const noNew = (sel: Locator) => expect(sel.locator('option', { hasText: /^\+ New/ })).toHaveCount(0)
const uniq = () => Date.now().toString(36).slice(-4).toUpperCase()

/** [screen, button that opens the form, branch lists on it] */
const BRANCH_FORMS: [string, string, string[]][] = [
  ['finance/amortization', 'amz-new', ['amz-cc', 'amz-branch']],
  ['finance/recurring', 'rec-new', ['rec-branch']],
  ['finance/customer-advances', 'cadv-new', ['cadv-branch']],
  ['finance/opening', '', ['ob-branch']],
  ['hr/recruitment', 'rec-new-job', ['rec-job-branch']],
]

test('owner: every branch list on these forms offers "+ New branch"; Finance, who may not add branches, is not offered it', async ({ page }) => {
  for (const [who, may] of [['layla', true], ['arjun', false]] as const) {
    await signIn(page, who)
    for (const [path, open, lists] of BRANCH_FORMS) {
      if (who === 'arjun' && path === 'hr/recruitment') continue // not Finance's screen
      await page.goto('/#/' + path)
      if (open) await page.getByTestId(open).click()
      for (const id of lists) {
        const sel = page.getByTestId(id)
        await expect(sel).toBeVisible()
        if (may) await hasNew(sel, 'branch'); else await noNew(sel)
      }
      if (may) await shot(page, `gapfix-g1-${path.replace('/', '-')}`)
    }
  }
})

test('owner: "+ New branch" on a customer advance opens a popup over it; the amount typed stays and the new branch is picked', async ({ page }) => {
  await signIn(page, 'layla')
  const u = uniq()
  await page.goto('/#/finance/customer-advances')
  await page.getByTestId('cadv-new').click()
  const amount = page.getByTestId('cadv-amount')
  await amount.fill('750')
  await page.getByTestId('cadv-branch').selectOption('__new__')
  const pop = page.locator('.drawer.drawer-quick').last()
  await expect(pop.locator('h2')).toHaveText('New branch')
  await pop.getByTestId('br-code').fill(`F${u}`.slice(0, 5))
  await pop.getByTestId('br-name').fill(`Fujairah ${u}`)
  await pop.getByTestId('br-city').fill('Fujairah')
  await shot(page, 'gapfix-g1-new-branch-popup-on-advance')
  await pop.getByTestId('br-save').click()
  await okToast(page, `Fujairah ${u}`)
  await expect(page.locator('.drawer.drawer-quick')).toHaveCount(0)
  await expect(page.getByTestId('cadv-branch').locator('option:checked')).toHaveText(`Fujairah ${u}`)
  await expect(amount).toHaveValue('750')
  await shot(page, 'gapfix-g1-new-branch-picked')
})

test('expense claim: the Owner gets "+ New account" on a line and it opens over the claim; HR, who may not add accounts, does not', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/hr/claims')
  await page.getByTestId('claim-new').click()
  await page.getByTestId('claim-desc-0').fill('Parking at the port')
  const acc = page.getByTestId('claim-acc-0')
  await hasNew(acc, 'account')
  await acc.selectOption('__new__')
  const pop = page.locator('.drawer.drawer-quick').last()
  await expect(pop.locator('h2')).toHaveText('New ledger account')
  await expect(page.getByTestId('claim-desc-0')).toHaveValue('Parking at the port')
  await shot(page, 'gapfix-g4-new-account-on-claim')
  await page.keyboard.press('Escape')
  await expect(page.locator('.drawer.drawer-quick')).toHaveCount(0)
  await expect(page.getByTestId('claim-desc-0')).toHaveValue('Parking at the port')
  await signIn(page, 'mariam')
  await page.goto('/#/hr/claims')
  await page.getByTestId('claim-new').click()
  await noNew(page.getByTestId('claim-acc-0'))
})

test('HR: "+ New employee" on a leave request opens a popup over it; the note typed stays and the new employee is picked', async ({ page }) => {
  await signIn(page, 'mariam')
  const u = uniq()
  await page.goto('/#/hr/leave')
  await page.getByTestId('lv-new').click()
  await page.getByTestId('lv-note').fill(`Family visit ${u}`)
  await page.getByTestId('lv-emp').selectOption('__new_employee')
  const pop = page.getByTestId('lv-new-emp')
  await expect(pop).toHaveAttribute('role', 'dialog')
  await expect(page.locator('.modal-wrap')).toHaveCount(1)
  await pop.getByTestId('emp-name').fill(`Sami Haddad ${u}`)
  await pop.getByTestId('emp-basic').fill('4200')
  await pop.getByTestId('emp-pay-method').selectOption('cash')
  await pop.getByTestId('emp-docs-later').check()
  await shot(page, 'gapfix-g5-new-employee-popup-on-leave')
  await pop.getByTestId('emp-save').click()
  await okToast(page, `Sami Haddad ${u} added as`)
  await expect(page.getByTestId('lv-new-emp')).toHaveCount(0)
  await expect(page.getByTestId('lv-emp').locator('option:checked')).toContainText(`Sami Haddad ${u}`)
  await expect(page.getByTestId('lv-note')).toHaveValue(`Family visit ${u}`)
  await shot(page, 'gapfix-g5-new-employee-picked-on-leave')
})

test('HR: "+ New employee" on an expense claim opens as a popup too; Esc closes only the popup', async ({ page }) => {
  await signIn(page, 'mariam')
  await page.goto('/#/hr/claims')
  await page.getByTestId('claim-new').click()
  await page.getByTestId('claim-desc-0').fill('Taxi to customs')
  await page.getByTestId('claim-emp').selectOption('__new_employee')
  await expect(page.getByTestId('claim-new-emp')).toHaveAttribute('role', 'dialog')
  await shot(page, 'gapfix-g5-new-employee-popup-on-claim')
  await page.getByTestId('claim-new-emp').getByTestId('emp-name').press('Escape')
  await expect(page.getByTestId('claim-new-emp')).toHaveCount(0)
  await expect(page.getByTestId('claim-desc-0')).toHaveValue('Taxi to customs')
})

test('owner: a master\'s own New form has Cancel beside Save; Cancel with something typed asks first; "+ New" popups have none', async ({ page }) => {
  await signIn(page, 'layla')
  const forms: [string, string, string][] = [
    ['inventory/items', 'New item', 'item-sku'], ['crm/customers', 'New customer', 'party-name'],
    ['inventory/units', 'New unit', ''], ['finance/accounts', 'New group', ''],
  ]
  for (const [path, btn, field] of forms) {
    await page.goto('/#/' + path)
    await page.locator('main').getByRole('button', { name: btn, exact: true }).first().click()
    const foot = page.locator('aside.drawer').last().locator('.drawer-foot')
    await expect(foot.getByTestId('master-cancel')).toBeVisible()
    await shot(page, `gapfix-g6-${path.replace('/', '-')}`)
    if (field) {
      await page.getByTestId(field).fill('Typed then cancelled')
      await foot.getByTestId('master-cancel').click()
      await expect(page.locator('.modal')).toContainText('Discard what you entered?')
      await page.getByTestId('discard-yes').click()
    } else await foot.getByTestId('master-cancel').click()
    await expect(page.locator('aside.drawer')).toHaveCount(0)
  }
  // a "+ New" popup over an invoice keeps only its own buttons (BR-07: the customer picker is pick-only, so the
  // warehouse "+ New" is the popup checked here)
  await page.goto('/#/sales/invoices')
  await page.locator('main').getByRole('button', { name: 'New invoice', exact: true }).first().click()
  await expect(page.getByTestId('so-customer').locator('option[value="__new__"]')).toHaveCount(1) // 20 Dec: offered again
  await page.getByTestId('so-wh').selectOption('__new__')
  await expect(page.locator('aside.drawer')).toHaveCount(2)
  await expect(page.locator('aside.drawer').last().getByTestId('master-cancel')).toHaveCount(0)
})

test('quick reloads: refreshing over and over waits when the server says too many requests, and the user stays signed in', async ({ page }) => {
  test.setTimeout(180_000)
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices')
  let refused = 0
  page.on('response', r => { if (r.status() === 429) refused++ })
  for (let i = 0; i < 35; i++) { await page.reload(); await page.waitForTimeout(600) }
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('login-email')).toHaveCount(0)
  await expect(page.locator('main')).toContainText('Invoices')
  await shot(page, 'gapfix-f3-still-signed-in-after-reloads')
  test.info().annotations.push({ type: 'refused then retried', description: String(refused) })
})

test('one button order everywhere: popups put Save first and Cancel last, as the side panels do (Save, Reset, Cancel)', async ({ page }) => {
  await signIn(page, 'layla')
  const lastIsCancel = async (name: string) => {
    const btns = (await page.locator('.modal-actions').last().locator('button').allInnerTexts()).map(t => t.trim())
    expect(btns.at(-1), `${name}: ${btns.join(', ')}`).toBe('Cancel')
    expect(btns.indexOf('Cancel')).toBe(btns.length - 1)
    await shot(page, `gapfix-g7-${name}`)
    await page.keyboard.press('Escape')
  }
  // the side panel: Save, Reset, Cancel
  await page.goto('/#/sales/invoices')
  await page.locator('main').getByRole('button', { name: 'New invoice', exact: true }).first().click()
  const foot = (await page.locator('aside.drawer').last().locator('.drawer-foot button').allInnerTexts()).map(t => t.trim())
  expect(foot.slice(-2)).toEqual(['Reset', 'Cancel'])
  // a "+ New" popup over it
  await page.getByTestId('so-currency').selectOption('__new__')
  await expect(page.locator('.modal')).toContainText('New currency')
  await lastIsCancel('new-currency-over-invoice')
  await page.keyboard.press('Escape')
  // a popup form on a screen
  await page.goto('/#/sales/price-lists')
  await page.locator('main').getByRole('button', { name: 'New price list', exact: true }).first().click()
  await expect(page.locator('.modal')).toContainText('New price list')
  await lastIsCancel('new-price-list')
})

/* Combined regression (final), 9 Dec: a popup opened from a dropdown left the cursor on the panel under it, so Esc did
   nothing and the popup stayed over every screen after it. Popups now take the cursor (the first field, or the popup). */
test('popups take the cursor: "+ New employee" on a new project closes with Esc and the project form stays; Compare editions closes with Esc', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/projects/list')
  await page.locator('main').first().locator('button:visible').filter({ hasText: /^(\+\s*)?New\b/ }).first().click()
  const drawer = page.locator('.drawer').last()
  await expect(drawer).toBeVisible()
  await page.getByTestId('project-manager').selectOption('__new_employee')
  const pop = page.getByTestId('project-manager-new-emp')
  await expect(pop).toBeVisible()
  await expect(pop.getByTestId('emp-name')).toBeFocused()
  await shot(page, 'gapfix-g8-new-employee-popup-has-cursor')
  await page.keyboard.press('Escape')
  await expect(pop).toHaveCount(0)
  await expect(drawer).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.drawer')).toHaveCount(0)
  await page.goto('/#/settings/company')
  await page.getByTestId('settings-compare').click()
  await expect(page.getByTestId('ed-compare')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('ed-compare')).toHaveCount(0)
})
