import { test, expect, type Page } from '@playwright/test'

/* Search on Masters › Item Categories (20 Dec), as each role, from the first step to the last: the Owner builds a small
   tree, finds a category by any part of its name and by words spread over its path, works on the one found (rename,
   subcategory, switch off) without losing the search, and finds a switched-off one only with Show inactive; Warehouse
   searches and edits; Sales and Finance search but get no edit buttons where they may not edit; HR is refused the screen.
   Arabic and a 390px phone too. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const signIn = async (page: Page, who: string, lang: 'en' | 'ar' = 'en') => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.evaluate(l => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = l; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }, lang)
  await page.reload()
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 15_000 })
}
const toast = (page: Page) => page.locator('.toast').last()
const row = (page: Page, path: string) => page.getByTestId(`cat-${path}`)
const n = String(Date.now()).slice(-5)
const TOP = `Stationery ${n}`
const open = async (page: Page) => {
  await page.goto('/#/inventory/categories')
  await expect(page.getByTestId('cat-tree')).toBeVisible()
  await expect(page.getByTestId('cat-search')).toBeVisible()
}
const search = async (page: Page, q: string) => { await page.getByTestId('cat-search').fill(q) }
const addSub = async (page: Page, parent: string, name: string) => {
  await row(page, parent).getByRole('button', { name: parent.split(' › ').pop()!, exact: true }).click()
  await page.getByTestId('cat-new-sub').click()
  await page.getByTestId('cat-add-name').fill(name)
  await page.getByTestId('cat-add-save').click()
  await expect(toast(page)).toContainText(`${parent} › ${name} added`)
}
test.describe.configure({ mode: 'serial' })

test('Owner: finds a category by part of its name or words over its path, works on it, and finds switched-off ones only with Show inactive', async ({ page }) => {
  await signIn(page, 'layla')
  await open(page)
  await shot(page, 'cs-01-owner-search-box')
  // build Stationery › Pen › Ball Pen and Gel Pen, and Stationery › Paper › Copy Paper
  await page.getByTestId('cat-new-top').click()
  await page.getByTestId('cat-add-name').fill(TOP)
  await page.getByTestId('cat-add-save').click()
  await expect(toast(page)).toContainText(`${TOP} added`)
  await addSub(page, TOP, 'Pen')
  await addSub(page, `${TOP} › Pen`, 'Ball Pen')
  await addSub(page, `${TOP} › Pen`, 'Gel Pen')
  await addSub(page, TOP, 'Paper')
  await addSub(page, `${TOP} › Paper`, 'Copy Paper')

  // part of a name, any case: "BALL" finds Ball Pen; the categories above it stay, opened, and the others go
  await search(page, 'BALL')
  await expect(row(page, `${TOP} › Pen › Ball Pen`)).toBeVisible()
  await expect(row(page, `${TOP} › Pen › Ball Pen`)).toHaveClass(/found/)
  await expect(row(page, `${TOP} › Pen`)).toBeVisible()
  await expect(row(page, `${TOP} › Pen`)).not.toHaveClass(/found/)
  await expect(row(page, TOP)).toBeVisible()
  await expect(row(page, `${TOP} › Pen › Gel Pen`)).toHaveCount(0)
  await expect(row(page, `${TOP} › Paper`)).toHaveCount(0)
  await expect(row(page, 'Lighting')).toHaveCount(0)
  // the count is the categories found (other tests may have made a Ball Pen too), out of all of them
  await expect(page.getByTestId('cat-search-count')).toHaveText(new RegExp(`^${await page.locator('.cat-row.found').count()} of \\d+$`))
  // while searching everything found is open, so no fold buttons that would do nothing
  await expect(row(page, `${TOP} › Pen`).getByRole('button', { name: /^Fold|^Open/ })).toHaveCount(0)
  await shot(page, 'cs-02-owner-ball-found')

  // text in the middle of a name: "pen" finds Pen, Ball Pen and Gel Pen (and any other pen) but not Paper
  await search(page, 'pen')
  for (const p of [`${TOP} › Pen`, `${TOP} › Pen › Ball Pen`, `${TOP} › Pen › Gel Pen`]) await expect(row(page, p)).toHaveClass(/found/)
  await expect(row(page, `${TOP} › Paper`)).toHaveCount(0)

  // several words, any order, over the path: "copy stationery" finds Copy Paper under Stationery; "paper n" only the names with it
  await search(page, `copy ${TOP.toLowerCase()}`)
  await expect(row(page, `${TOP} › Paper › Copy Paper`)).toHaveClass(/found/)
  await expect(page.getByTestId('cat-search-count')).toHaveText(/^1 of /)
  await shot(page, 'cs-03-owner-words-over-path')

  // nothing found: says so, with a way back
  await search(page, 'zzqx')
  await expect(page.getByTestId('cat-search-none')).toContainText('No category matches “zzqx”')
  await expect(page.getByTestId('cat-search-count')).toHaveText(/^0 of /)
  await shot(page, 'cs-04-owner-nothing-found')
  await page.getByTestId('cat-search-none').getByRole('button', { name: 'Clear search' }).click()
  await expect(page.getByTestId('cat-search')).toHaveValue('')
  await expect(row(page, 'Lighting')).toBeVisible()
  await expect(page.getByTestId('cat-search-count')).toHaveCount(0)

  // pick a found category and work on it from the same screen; the search stays as typed
  await search(page, 'gel')
  await row(page, `${TOP} › Pen › Gel Pen`).getByRole('button', { name: 'Gel Pen', exact: true }).click()
  await expect(page.getByTestId('cat-panel')).toBeVisible()
  await expect(page.getByTestId('cat-delete')).toBeVisible()
  await page.getByTestId('cat-rename').click()
  await page.getByTestId('cat-rename-name').fill(`Gel Ink ${n}`)
  await page.getByTestId('cat-rename-save').click()
  await expect(toast(page)).toContainText(`Renamed to Gel Ink ${n}`)
  await expect(page.getByTestId('cat-search')).toHaveValue('gel')
  await expect(row(page, `${TOP} › Pen › Gel Ink ${n}`)).toHaveClass(/found/)
  await shot(page, 'cs-05-owner-renamed-from-search')

  // switch the unused one off: a search for its own name finds it only once Show inactive is ticked
  await search(page, `ink ${n}`)
  await expect(row(page, `${TOP} › Pen › Gel Ink ${n}`)).toHaveClass(/found/)
  await page.getByTestId('cat-off').click()
  await expect(toast(page)).toContainText('switched off')
  await expect(page.getByTestId('cat-off')).toHaveCount(0)
  await expect(page.getByTestId('cat-on')).toBeVisible()
  await row(page, `${TOP} › Pen`).getByRole('button', { name: 'Pen', exact: true }).click()
  await expect(row(page, `${TOP} › Pen › Gel Ink ${n}`)).toHaveCount(0)
  await expect(page.getByTestId('cat-search-none')).toContainText('Tick Show inactive')
  await page.getByTestId('cat-show-off').check()
  await expect(row(page, `${TOP} › Pen › Gel Ink ${n}`)).toHaveClass(/found/)
  await expect(row(page, `${TOP} › Pen › Gel Ink ${n}`)).toContainText('inactive')
  await shot(page, 'cs-06-owner-inactive-found')
  await page.getByTestId('cat-show-off').uncheck()

  // Escape in the box clears it; the tree comes back folded as before
  await page.getByTestId('cat-search').press('Escape')
  await expect(page.getByTestId('cat-search')).toHaveValue('')
  await expect(row(page, 'Lighting')).toBeVisible()
  await expect(page.getByTestId('cat-search-clear')).toHaveCount(0)
  // the clear button does the same
  await search(page, 'ball')
  await page.getByTestId('cat-search-clear').click()
  await expect(page.getByTestId('cat-search')).toHaveValue('')
})

test('Warehouse: searches the tree and can still add a subcategory to the one found', async ({ page }) => {
  await signIn(page, 'yousuf')
  await open(page)
  await search(page, 'copy paper')
  await expect(row(page, `${TOP} › Paper › Copy Paper`)).toHaveClass(/found/)
  await row(page, `${TOP} › Paper › Copy Paper`).getByRole('button', { name: 'Copy Paper', exact: true }).click()
  await expect(page.getByTestId('cat-new-sub')).toBeVisible()
  await page.getByTestId('cat-new-sub').click()
  await page.getByTestId('cat-add-name').fill('A4 Copy Paper')
  await page.getByTestId('cat-add-save').click()
  await expect(toast(page)).toContainText(`${TOP} › Paper › Copy Paper › A4 Copy Paper added`)
  // the new one matches the search too, and shows under it
  await expect(row(page, `${TOP} › Paper › Copy Paper › A4 Copy Paper`)).toHaveClass(/found/)
  await shot(page, 'cs-07-warehouse-search-add-sub')
})

for (const who of ['aisha', 'arjun'] as const) test(`${who === 'aisha' ? 'Sales' : 'Finance'}: may search the categories; edit buttons only where the role may edit`, async ({ page }) => {
  await signIn(page, who)
  const st = (await page.request.get('/api/item-categories')).status()
  await page.goto('/#/inventory/categories')
  await page.waitForLoadState('networkidle')
  if (st !== 200) {
    await expect(page.getByTestId('cat-tree')).toHaveCount(0)
    await shot(page, `cs-08-${who}-refused`)
    return
  }
  const canEdit = (await (await page.request.get('/api/item-categories')).json()).canEdit
  await expect(page.getByTestId('cat-search')).toBeVisible()
  await search(page, 'ball')
  await expect(row(page, `${TOP} › Pen › Ball Pen`)).toHaveClass(/found/)
  await row(page, `${TOP} › Pen › Ball Pen`).getByRole('button', { name: 'Ball Pen', exact: true }).click()
  await expect(page.getByTestId('cat-panel')).toBeVisible()
  await expect(page.getByTestId('cat-actions')).toHaveCount(canEdit ? 1 : 0)
  await expect(page.getByTestId('cat-new-top')).toHaveCount(canEdit ? 1 : 0)
  await shot(page, `cs-08-${who}-search`)
})

test('HR: Item Categories is refused, with no search and no tree', async ({ page }) => {
  await signIn(page, 'mariam')
  await page.goto('/#/inventory/categories')
  await page.waitForLoadState('networkidle')
  await expect(page.getByTestId('cat-tree')).toHaveCount(0)
  await expect(page.getByTestId('cat-search')).toHaveCount(0)
  await shot(page, 'cs-09-hr-refused')
})

test('Owner in Arabic: the search box and its count are in Arabic and still find the category', async ({ page }) => {
  await signIn(page, 'layla', 'ar')
  await open(page)
  await expect(page.getByTestId('cat-search')).toHaveAttribute('placeholder', 'تصفية هذه القائمة…')
  await expect(page.getByTestId('cat-search')).toHaveAttribute('aria-label', 'البحث في الفئات')
  await search(page, 'ball')
  await expect(row(page, `${TOP} › Pen › Ball Pen`)).toHaveClass(/found/)
  await expect(page.getByTestId('cat-search-count')).toContainText('من')
  await shot(page, 'cs-10-owner-arabic')
})

test('Owner on a 390px phone: the search box fits and finds the category', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  await open(page)
  const box = await page.getByTestId('cat-search-bar').boundingBox()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(390)
  await search(page, 'ball')
  await expect(row(page, `${TOP} › Pen › Ball Pen`)).toHaveClass(/found/)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await shot(page, 'cs-11-owner-phone')
})
