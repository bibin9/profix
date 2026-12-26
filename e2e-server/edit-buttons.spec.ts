import { test, expect, type Locator, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { drawer, go, list, post, shot, signIn, today, uniq, type Row } from './acceptance-helpers'

/* 25 Dec: branches, warehouses, projects and logged hours can be edited, by the roles that may, for as long as the record is
   still open; and every Edit button is in the theme colour, never white. */
test.use({ actionTimeout: 8_000 })
test.describe.configure({ timeout: 180_000 })
test.beforeEach(() => forgetBranches())
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 864e5).toISOString().slice(0, 10)
const n = uniq()

/** The button is filled with the theme's own colour, whatever the look. */
const themed = async (b: Locator) => {
  await expect(b).toBeVisible()
  await expect.poll(() => b.evaluate(e => {
    const g = document.createElement('i'); g.style.background = 'var(--edit)'; g.style.color = 'var(--on-edit)'; document.body.append(g)
    const want = getComputedStyle(g), is = getComputedStyle(e), r = [is.backgroundColor === want.backgroundColor, is.color === want.color, is.backgroundColor !== 'rgb(255, 255, 255)']
    g.remove(); return r.join()
  })).toBe('true,true,true')
}
const openProject = async (page: Page, name: string) => { await go(page, '/#/projects/list'); await page.getByText(name).first().click(); await expect(drawer(page)).toContainText(name) }

test('the Owner edits a branch and a warehouse on the same screen; no other role is offered it', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, '/#/branches/locations')
  const shj = (await list(page, '/branches')).find(b => /sharjah/i.test(b.name))!, wh = shj.warehouses[0]!
  const edit = page.getByTestId(`branch-edit-${shj.code}`); await themed(edit); await shot(page, 'branches-1-list-owner')
  await edit.click(); await expect(page.getByTestId('br-edit-name')).toHaveValue(shj.name); await shot(page, 'branches-2-edit-branch')
  await page.getByTestId('br-edit-name').fill(''); await page.getByTestId('br-edit-save').click(); await expect(page.locator('.toast').last()).toContainText('Branch name')
  await page.getByTestId('br-edit-name').fill(`${shj.name} Industrial`); await page.getByTestId('br-edit-save').click()
  await expect(page.locator('main')).toContainText(`${shj.name} Industrial`)
  await page.getByTestId(`warehouse-edit-${wh.code}`).click(); await shot(page, 'branches-3-edit-warehouse')
  await page.getByTestId('wh-edit-name').fill(`${wh.name} 2`); await page.getByTestId('wh-edit-save').click()
  await expect(page.locator('main')).toContainText(`${wh.name} 2`); await shot(page, 'branches-4-both-saved')
  const b = (await list(page, '/branches')).find(x => x.id === shj.id)!; expect([b.code, b.name, b.city]).toEqual([shj.code, `${shj.name} Industrial`, shj.city])
  for (const who of ['arjun', 'aisha', 'yousuf', 'mariam']) {
    await signIn(page, who); await go(page, '/#/branches/locations'); await page.waitForTimeout(400)
    await expect(page.locator('[data-testid^="branch-edit-"],[data-testid^="warehouse-edit-"]')).toHaveCount(0); await shot(page, `branches-5-${who}-no-edit`)
  }
  await signIn(page, 'layla')
  expect((await page.request.patch(`/api/branches/${shj.id}`, { data: { name: shj.name } })).status()).toBe(200)
  expect((await page.request.patch(`/api/warehouses/${wh.id}`, { data: { name: wh.name } })).status()).toBe(200)
})

test('Sales edits a project while it is open or on hold; Edit goes once it is completed; Finance and the other branch have none', async ({ page }) => {
  await signIn(page, 'layla'); const c = await post(page, '/customers', { name: `Fit-out client ${n}`, phone: '+971501112233', city: 'Dubai', creditDays: 0, creditLimit: '0' }), name = `Lobby lighting ${n}`
  await post(page, '/projects', { name, customerId: c.id, branchId: 'BR-DXB', start: day(-10), end: day(30), billing: 'fixed', contractValue: '10000', budgetCost: '6000', rate: '0' })
  await signIn(page, 'aisha'); await openProject(page, name); await themed(page.getByTestId('prj-edit')); await shot(page, 'project-1-sales')
  await page.getByTestId('prj-edit').click(); await expect(page.getByTestId('project-name')).toHaveValue(name); await expect(page.getByTestId('project-value')).toHaveValue(/10,?000/); await shot(page, 'project-2-edit')
  await page.getByTestId('project-name').fill(`${name} phase 2`); await page.getByTestId('project-value').fill('12500'); await page.getByTestId('project-end').fill(day(45)); await page.getByTestId('project-save').click()
  const mine = async () => (await list(page, '/projects')).find(p => p.name.startsWith(name)) as Row
  await expect.poll(async () => { const p = await mine(); return [p.name, Number(p.contractValue), p.end].join('|') }).toBe(`${name} phase 2|12500|${day(45)}`)
  await signIn(page, 'layla'); expect(Number((await mine()).budgetCost ?? (await mine()).budget)).toBe(6000)
  await openProject(page, `${name} phase 2`); await page.getByTestId('prj-hold').click(); await expect(page.getByTestId('prj-reopen')).toBeVisible(); await themed(page.getByTestId('prj-edit')); await shot(page, 'project-3-on-hold')
  await signIn(page, 'arjun'); await openProject(page, `${name} phase 2`); await expect(page.getByTestId('prj-edit')).toHaveCount(0); await shot(page, 'project-4-finance-no-edit')
  await signIn(page, 'yousuf'); await go(page, '/#/projects/list'); await expect(page.locator('main')).not.toContainText(name)
  await signIn(page, 'layla'); await openProject(page, `${name} phase 2`); await page.getByTestId('prj-reopen').click(); await expect(page.getByTestId('prj-hold')).toBeVisible()
  const id = (await mine()).id; await post(page, `/projects/${id}/status`, { status: 'Completed' })
  await openProject(page, `${name} phase 2`); await expect(page.getByTestId('prj-edit')).toHaveCount(0); await shot(page, 'project-5-completed-no-edit')
})

test('hours are corrected from the Timesheets list until they are invoiced', async ({ page }) => {
  await signIn(page, 'layla'); const c = await post(page, '/customers', { name: `Hourly client ${n}`, phone: '+971501112233', city: 'Dubai', creditDays: 30, creditLimit: '0' }), name = `Site visits ${n}`
  await post(page, '/projects', { name, customerId: c.id, branchId: 'BR-DXB', start: day(-10), end: day(30), billing: 'time', contractValue: '0', budgetCost: '0', rate: '180' })
  await openProject(page, name); await page.getByTestId('prj-log').click()
  // the people load with the form, and the list starts with + New employee and Choose: take the first real person
  const emp = page.getByTestId('time-emp'), people = () => emp.locator('option').evaluateAll(o => (o as HTMLOptionElement[]).map(x => x.value).filter(v => v && !v.startsWith('_')))
  await expect.poll(async () => (await people()).length).toBeGreaterThan(0); await emp.selectOption((await people())[0]); await page.getByTestId('time-hours').fill('3'); await page.getByTestId('time-note').fill('Survey'); await page.getByTestId('time-save').click()
  const p = (await list(page, '/projects')).find(x => x.name === name)!
  await go(page, '/#/projects/timesheets')
  const row = page.getByRole('row', { name: new RegExp(name) }).first(), edit = row.locator('[data-testid^="ts-edit-"]'); await themed(edit); await shot(page, 'hours-1-list')
  await edit.click(); await expect(page.getByTestId('time-hours')).toHaveValue(/^3/); await expect(page.getByTestId('time-date')).toHaveValue(today()); await shot(page, 'hours-2-edit')
  await page.getByTestId('time-hours').fill('4.5'); await page.getByTestId('time-save').click(); await expect(row).toContainText('4.5'); await shot(page, 'hours-3-saved')
  await post(page, `/projects/${p.id}/bill`, {}); await go(page, '/#/projects/timesheets')
  await expect(row).toBeVisible(); await expect(row.locator('[data-testid^="ts-edit-"]')).toHaveCount(0); await shot(page, 'hours-4-invoiced-no-edit')
})

test('Edit is in the theme colour on the profile pages and in every look, light and dark', async ({ page }) => {
  await signIn(page, 'layla')
  for (const kind of ['customers', 'suppliers', 'items'] as const) {
    await go(page, `/#/masters/${kind}`); await page.locator('main tbody tr').first().locator('td').nth(1).click(); await expect(page.locator('.drawer').last()).toBeVisible()
    const e = page.getByRole('button', { name: /^Edit( details| item)?$/ }).filter({ visible: true }).first(); await themed(e); await shot(page, `colour-profile-${kind}`)
  }
  await page.goto('/#/branches/locations'); await page.reload(); const b = page.locator('[data-testid^="branch-edit-"]').first(); await themed(b)
  for (const look of ['daylight', 'midnight', 'classic']) {
    await page.getByTestId('user-menu').click(); await page.getByTestId(`look-${look}`).click(); await page.keyboard.press('Escape')
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(look)
    await themed(b); await shot(page, `colour-look-${look}`)
  }
  await page.getByTestId('user-menu').click(); await page.getByTestId('look-company').click()
})
