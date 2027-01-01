import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { test, expect, type Browser, type Locator, type Page } from '@playwright/test'

/* 23 Dec request: paging and search on every recently built screen, with long lists and as each role that opens them.
   Runs last (its name), because it fills the sample company with hundreds of records. */
const PW = 'Profix-e2e-2026'
const DB = `${(process.env.TEST_ADMIN_URL ?? 'postgres://profix:profix@localhost:5432/postgres').replace(/\/[^/]*$/, '')}/${process.env.DB ?? 'profix_e2e'}`
const SHOTS = process.env.PAGING_SHOTS
const shot = async (page: Page, name: string) => { if (!SHOTS) return; if (!existsSync(SHOTS)) mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) }
const sql = (q: string) => execFileSync('psql', [DB, '-v', 'ON_ERROR_STOP=1', '-Atqc', q]).toString().trim()

test.beforeAll(() => {
  if (sql(`SELECT count(*) FROM delivery_note WHERE id='vdn1'`) === '0') execFileSync('psql', [DB, '-v', 'ON_ERROR_STOP=1', '-q', '-f', path.join(import.meta.dirname, 'fixtures/paging-volume.sql')])
})

async function as(browser: Browser, who: string, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ baseURL: 'http://localhost:4100', viewport, timezoneId: 'Asia/Dubai', reducedMotion: 'reduce' })
  const page = await ctx.newPage()
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  expect((await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })).ok()).toBe(true)
  await page.goto('/')
  await expect(page.locator('main h1').first()).toBeVisible({ timeout: 20_000 })
  return { page, errors, close: () => ctx.close() }
}
const go = async (page: Page, hash: string) => { await page.evaluate(h => { location.hash = `#/${h}` }, hash); await page.waitForTimeout(300) }
/** The whole pager: how many there are, the next, last and previous page, another page size, all rows. */
async function pages(box: Locator, rows: Locator, total: number) {
  const pager = box.getByTestId('grid-pager')
  await expect(pager).toContainText(`1–50 of ${total}`)
  await expect(rows).toHaveCount(50)
  const first = await rows.first().innerText()
  await pager.getByTestId('grid-next').click()
  await expect(pager).toContainText(`51–${Math.min(100, total)} of ${total}`)
  expect(await rows.first().innerText()).not.toBe(first)
  await pager.getByTestId('grid-prev').click()
  await expect(pager).toContainText(`1–50 of ${total}`)
  await pager.getByTestId('grid-size').selectOption('100')
  await expect(rows).toHaveCount(Math.min(100, total))
  await pager.getByTestId('grid-size').selectOption('0')
  await expect(rows).toHaveCount(total, { timeout: 20_000 })
  await pager.getByTestId('grid-size').selectOption('50')
  await expect(rows).toHaveCount(50)
}
const count = (t: Locator) => t.locator('tbody tr')

test('Delivery Notes: all of them, not the newest 500; search by words in any order and by the date shown', async ({ browser }) => {
  for (const who of ['layla', 'aisha', 'yousuf']) {
    const { page, errors, close } = await as(browser, who)
    const seen = await page.request.get('/api/delivery-notes?limit=1')
    const total = seen.ok() ? (await seen.json() as { total: number }).total : 0
    if (total <= 50) { await close(); continue }
    await go(page, 'sales/delivery-notes')
    const main = page.locator('main'), rows = main.locator('table.dt tbody tr')
    // the Owner sees every branch; the others start on their own branch
    if (who === 'layla') await expect(page.getByTestId('dn-count')).toContainText(new RegExp(`^${total} `), { timeout: 20_000 })
    else await expect(page.getByTestId('dn-count')).toContainText(/^[1-9]\d+ /, { timeout: 20_000 })
    if (who === 'layla') { expect(total).toBeGreaterThan(500); await shot(page, 'delivery-notes'); await pages(main, rows, total) }
    // the oldest one was past the old limit
    const oldest = sql(`SELECT doc_no FROM delivery_note WHERE id IN ('vdn1','vdn2','vdn3') ORDER BY id`).split('\n')
    if (who === 'layla') { await page.getByTestId('dt-search').fill(oldest[0]!); await expect(rows).toHaveCount(1) }
    await page.getByTestId('dt-search').fill('trading falcon')
    await expect(rows.first()).toContainText('Falcon Trading')
    await page.getByTestId('dt-search').fill('zzz-nothing'); await expect(rows).toHaveCount(1); await expect(main).toContainText('No delivery notes')
    expect(errors).toEqual([]); await close()
  }
})

test('My Tasks: pages, and a search on the branch, the amount and what is shown', async ({ browser }) => {
  const { page, errors, close } = await as(browser, 'mariam')
  await go(page, 'reports/approvals')
  const box = page.getByTestId('proc-approvals'), t = page.getByTestId('pa-table')
  await expect(t).toBeVisible({ timeout: 20_000 })
  const total = Number(/\((\d+)\)/.exec(await page.getByTestId('pa-tab-mine').innerText())![1])
  expect(total).toBeGreaterThan(300)
  await shot(page, 'my-tasks'); await box.getByTestId('grid-pager').scrollIntoViewIfNeeded(); await shot(page, 'my-tasks-pager')
  await pages(box, count(t), total)
  await page.getByTestId('pa-find').fill('LV-VOL-0400'); await expect(count(t)).toHaveCount(1); await expect(box.getByTestId('grid-pager')).toHaveCount(0)
  await page.getByTestId('pa-find').fill('leave trip'); await expect(count(t)).toHaveCount(50)
  await page.getByTestId('pa-find').fill('')
  // approving on page 2 stays on page 2
  await box.getByTestId('grid-next').click()
  await count(t).first().getByRole('button', { name: 'Approve' }).click()
  await expect(box.getByTestId('grid-pager')).toContainText(`51–100 of ${total - 1}`, { timeout: 15_000 })
  // To do
  await page.getByTestId('pa-tab-todo').click()
  const todo = page.getByTestId('todo-table')
  if (await todo.isVisible().catch(() => false)) await expect(count(todo).first()).toBeVisible()
  expect(errors).toEqual([]); await close()
})

test('To do: pages past 500 and a search on the due date', async ({ browser }) => {
  for (const who of ['layla', 'yousuf']) {
    const { page, errors, close } = await as(browser, who)
    await go(page, 'reports/approvals'); await page.getByTestId('pa-tab-todo').click()
    const t = page.getByTestId('todo-table'), box = page.getByTestId('todo-list')
    await expect(t).toBeVisible({ timeout: 20_000 })
    const total = Number(/of (\d+)/.exec(await box.getByTestId('grid-pager').innerText())![1])
    if (who === 'layla') { expect(total).toBeGreaterThanOrEqual(600); await pages(box, count(t), total); await shot(page, 'to-do') }
    const no = /SO-VOL-\d+/.exec(await count(t).nth(4).innerText())![0]
    await page.getByTestId('pa-find').fill(`deliver ${no}`); await expect(count(t)).toHaveCount(1); await expect(count(t)).toContainText(no)
    expect(errors).toEqual([]); await close()
  }
})

test('Drafts: search and pages on every Draft tab', async ({ browser }) => {
  for (const [who, hash, tab] of [['aisha', 'sales/delivery-notes', 'dn-tab-draft'], ['layla', 'sales/returns', 'tab-draft'], ['layla', 'procurement/returns', 'tab-draft'], ['layla', 'inventory/entries', 'tab-draft'], ['arjun', 'finance/journal', 'tab-draft']] as const) {
    const { page, errors, close } = await as(browser, who)
    await go(page, hash); await page.getByTestId(tab).first().click()
    const t = page.getByTestId('pdraft-table'), rows = count(t), main = page.locator('main')
    await expect(t).toBeVisible({ timeout: 20_000 })
    const box = main.locator('.card', { has: t }).last()
    const total = Number(/of (\d+)/.exec(await box.getByTestId('grid-pager').innerText())![1])
    expect(total, hash).toBeGreaterThanOrEqual(600)
    if (hash === 'sales/delivery-notes') { await shot(page, 'drafts'); await pages(box, rows, total) }
    const no = (await rows.nth(3).locator('b').first().innerText()).trim(), amount = Number(no.slice(-4)) * 1000 + 0.5
    await page.getByTestId('pdraft-search').fill(`${amount.toLocaleString('en', { minimumFractionDigits: 2 })} ${no.toLowerCase()}`); await expect(rows, hash).toHaveCount(1); await expect(rows.first()).toContainText(no)
    if (hash === 'sales/delivery-notes') await shot(page, 'drafts-search-amount')
    await page.getByTestId('pdraft-search').fill('trading pearl draft'); await expect(rows).toHaveCount(50)
    await page.getByTestId('pdraft-search').fill('zzz'); await expect(page.getByTestId('pdraft-none').last()).toBeVisible(); await expect(page.getByTestId('pdraft-search')).toHaveValue('zzz')
    expect(errors).toEqual([]); await close()
  }
})

test('Return requests: search and pages, for sales and for purchase', async ({ browser }) => {
  for (const [who, hash, kind] of [['layla', 'sales/returns', 'sales'], ['aisha', 'sales/returns', 'sales'], ['layla', 'procurement/returns', 'purchase']] as const) {
    const { page, errors, close } = await as(browser, who)
    await go(page, hash)
    const box = page.getByTestId(`rr-list-${kind}`), rows = count(box.locator('table'))
    await expect(rows.first()).toBeVisible({ timeout: 20_000 })
    const total = Number(/of (\d+)/.exec(await box.getByTestId('grid-pager').innerText())![1])
    expect(total).toBeGreaterThanOrEqual(who === 'layla' ? 600 : 200)
    if (who === 'layla') { await pages(box, rows, total); await page.evaluate(() => scrollTo(0, 0)); await shot(page, `return-requests-${kind}`) }
    await page.getByTestId(`rr-${kind}-search`).fill(kind === 'sales' ? 'damaged 1196 ready' : 'damaged 1197'); await expect(rows).toHaveCount(1)
    await page.getByTestId(`rr-${kind}-search`).fill('zzz'); await expect(page.getByTestId(`rr-${kind}-none`)).toBeVisible()
    expect(errors).toEqual([]); await close()
  }
})

test('Deleted Documents: a search over the customer, number and amount, a date range, and pages past 500', async ({ browser }) => {
  for (const who of ['layla']) {
    const { page, errors, close } = await as(browser, who)
    await go(page, 'settings/deleted')
    const main = page.getByTestId('deleted-docs'), rows = main.locator('table.dt tbody tr')
    await expect(rows.first()).toBeVisible({ timeout: 20_000 })
    const total = Number(/of (\d+)/.exec(await main.getByTestId('grid-pager').innerText())![1]); expect(total).toBeGreaterThanOrEqual(620)
    if (who === 'layla') { await shot(page, 'deleted-documents'); await pages(main, rows, total) }
    await page.getByTestId('dt-search').fill('oasis 613'); await expect(rows).toHaveCount(1); await expect(rows.first()).toContainText('INV-DEL-613')
    await page.getByTestId('dt-search').fill(''); await page.getByTestId('dt-date').selectOption('This month'); await expect(main).toContainText(new RegExp(`\\d+ of ${total}`))
    expect(errors).toEqual([]); await close()
  }
})

test('Audit Log: All rows really shows them all, and a user is found by name', async ({ browser }) => {
  const { page, errors, close } = await as(browser, 'layla')
  await go(page, 'settings/audit')
  const rows = page.locator('main table.dt tbody tr')
  await page.getByTestId('audit-user').selectOption('aisha')
  await expect(page.getByTestId('audit-count')).toHaveText(/^1,?[2-9]\d\d /, { timeout: 15_000 })
  const total = Number((await page.getByTestId('audit-count').innerText()).replace(/\D/g, ''))
  await expect(rows).toHaveCount(50)
  await page.getByTestId('grid-next').click(); await expect(page.getByTestId('grid-pager')).toContainText('51–100')
  await page.getByTestId('grid-size').selectOption('0'); await expect(rows).toHaveCount(total, { timeout: 30_000 })
  await page.getByTestId('audit-bar-clear').click(); await page.getByTestId('grid-size').selectOption('50').catch(() => undefined)
  await page.getByTestId('audit-search').fill('Falcon 1199'); await expect(rows).toHaveCount(1); await shot(page, 'audit-log')
  sql(`INSERT INTO audit_log(company_id,user_id,action,entity,entity_id,after) VALUES ('marwa','layla','update','user','vu42','{"active":true}')`)
  await page.getByTestId('audit-search').fill('Volume User 42'); await expect(rows).toHaveCount(1)
  expect(errors).toEqual([]); await close()
})

test('Users: search by name, role and email, and pages', async ({ browser }) => {
  const { page, errors, close } = await as(browser, 'layla')
  await go(page, 'settings/users')
  const t = page.getByTestId('users-table'), box = page.locator('main section, main .section').filter({ has: t }).first()
  await expect(t).toBeVisible({ timeout: 20_000 })
  const n = Number(sql(`SELECT count(*) FROM app_user WHERE company_id='marwa' AND NOT agent`))
  await pages(box, count(t), n); await page.evaluate(() => scrollTo(0, 0)); await shot(page, 'users')
  await page.getByTestId('users-search').fill('user 42 volume'); await expect(count(t)).toHaveCount(1)
  await page.getByTestId('user-edit-vu42').click(); await expect(page.locator('.modal')).toBeVisible()
  expect(errors).toEqual([]); await close()
})

test('Stock count: words in any order, a barcode, and nothing typed is lost between pages', async ({ browser }) => {
  for (const who of ['yousuf', 'layla']) {
    const { page, errors, close } = await as(browser, who)
    await go(page, 'inventory/count')
    const card = page.locator('main .table-card').filter({ has: page.locator('.line-table') }), rows = count(card.locator('table'))
    await expect(rows).toHaveCount(50, { timeout: 20_000 })
    const find = page.getByPlaceholder('SKU, name or barcode')
    const total = Number(/of (\d+)/.exec(await card.getByTestId('grid-pager').innerText())![1])
    await rows.first().locator('input').fill('7')
    await card.getByTestId('grid-next').click(); await expect(card.getByTestId('grid-pager')).toContainText(`51–100 of ${total}`)
    await rows.first().locator('input').fill('3')
    await card.getByTestId('grid-prev').click(); await expect(rows.first().locator('input')).toHaveValue('7')
    await find.fill('cable copper'); await expect(rows.first()).toContainText('Copper Cable'); await expect(rows.filter({ hasNotText: /copper/i })).toHaveCount(0)
    await find.fill('99000077'); await expect(rows).toHaveCount(1); await expect(rows).toContainText('VI-0077')
    await find.fill('zzz'); await expect(card).toContainText('No records match these filters.')
    await find.fill(''); await expect(page.getByRole('button', { name: /2 counted/ })).toBeVisible(); await shot(page, `stock-count-${who}`)
    expect(errors).toEqual([]); await close()
  }
})

test('Customer groups and prices: the form pages its customers and keeps the ticks; the lists find what they show', async ({ browser }) => {
  for (const who of ['aisha', 'layla']) {
    const { page, errors, close } = await as(browser, who)
    await go(page, 'sales/price-lists')
    const cp = page.getByTestId('cp-all'), rows = cp.locator('tbody tr')
    await expect(rows.first()).toBeVisible({ timeout: 20_000 })
    await cp.getByTestId('dt-search').fill('starts later'); await expect(rows).toHaveCount(12)
    await cp.getByTestId('dt-search').fill('1,077.50'); await expect(rows).toHaveCount(1)
    await cp.getByTestId('dt-search').fill('vc77'); await expect(cp).toContainText(/0 of/)
    const cg = page.getByTestId('cg-all')
    await cg.getByTestId('dt-search').fill('001 group')
    await expect(cg.locator('tbody tr').first()).toContainText('Group 001')
    const edit = cg.locator('tbody tr').first()
    const pencil = edit.getByRole('button', { name: /^Edit/ })
    const form = page.getByTestId('cg-form')
    if (await pencil.count()) {
      await edit.hover(); await pencil.click(); await expect(form).toBeVisible()
      await expect(form.locator('.cg-row')).toHaveCount(51)
      await expect(page.getByTestId('cg-picked')).toContainText('3')
      await form.getByTestId('grid-next').click(); await form.locator('.cg-row').nth(5).click(); await expect(page.getByTestId('cg-picked')).toContainText('4')
      await form.getByTestId('cg-search').fill('oasis 9 trading'); await expect(form.locator('.cg-row').nth(1)).toContainText('Oasis')
      await form.getByTestId('cg-search').fill(''); await page.getByTestId('cg-only').check(); await expect(form.locator('.cg-row')).toHaveCount(5); await page.getByTestId('cg-only').uncheck()
      await shot(page, `customer-group-form-${who}`)
    } else if (who === 'layla') throw new Error('the Owner has no Edit on a customer group')
    expect(errors).toEqual([]); await close()
  }
})

test('Return from several invoices: every invoice of the customer, not the first 40', async ({ browser }) => {
  test.setTimeout(180_000)
  const { page, errors, close } = await as(browser, 'layla')
  const have = Number(sql(`SELECT count(*) FROM sales_invoice WHERE customer_id='c8'`))
  for (let i = have; i < 55; i++) { const r = await page.request.post('/api/sales-invoices', { data: { customerId: 'c8', wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: '1' }], deliver: true } }); expect(r.ok(), await r.text()).toBe(true) }
  await page.reload(); await expect(page.locator('main h1').first()).toBeVisible()
  await go(page, 'sales/returns')
  await page.getByRole('button', { name: 'New sales return' }).first().click()
  await page.getByTestId('pick-multi-btn').click()
  await page.getByTestId('ret-multi-party').selectOption('c8')
  const rows = count(page.getByTestId('ret-multi-docs'))
  await expect(rows).toHaveCount(50, { timeout: 30_000 })
  await expect(page.locator('.drawer').getByTestId('grid-pager')).toContainText(/of 5\d/)
  await shot(page, 'return-several-invoices')
  await page.getByTestId('ret-multi-search').fill('led-12'); await expect(rows).toHaveCount(50)
  const last = sql(`SELECT doc_no FROM sales_invoice WHERE customer_id='c8' ORDER BY doc_no LIMIT 1`)
  await page.getByTestId('ret-multi-search').fill(last); await expect(rows).toHaveCount(1); await rows.locator('input').check()
  await page.getByTestId('ret-multi-search').fill(''); await expect(page.getByTestId('ret-multi-lines')).toContainText(last)
  expect(errors).toEqual([]); await close()
})

test('Process Setup: long tick lists of people have a search that keeps what is ticked', async ({ browser }) => {
  const { page, errors, close } = await as(browser, 'layla')
  await go(page, 'settings/process')
  await expect(page.locator('main h1').first()).toBeVisible()
  await page.getByText('Approvers', { exact: true }).first().click()
  // the users' departments: one typed, another searched for, and nothing lost
  const people = page.getByTestId('ps-people')
  await expect(people.locator('tbody tr')).toHaveCount(50)
  await people.getByTestId('ps-dept-Aisha Karim').fill('Sales desk')
  await page.getByTestId('ps-people-search').fill('77 volume'); await expect(people.locator('tbody tr')).toHaveCount(1)
  await page.getByTestId('ps-people-search').fill('sales desk'); await expect(people.getByTestId('ps-dept-Aisha Karim')).toHaveValue('Sales desk')
  await page.getByTestId('ps-people-search').fill('')
  await page.getByTestId('ps-group-new').first().click()
  const pop = page.getByTestId('ps-group-pop')
  await pop.getByTestId('ps-group-user-Volume User 7').check()
  await pop.getByTestId('ps-group-user-find').fill('42 volume')
  await expect(pop.locator('.ps-check')).toHaveCount(2)
  await expect(pop.getByTestId('ps-group-user-Volume User 7')).toBeChecked(); await shot(page, 'approver-group-members')
  expect(errors).toEqual([]); await close()
})

test('Salesmen and the ageing reports have a search of their own table', async ({ browser }) => {
  const { page, errors, close } = await as(browser, 'layla')
  for (const [hash, term] of [['finance/payables-ageing', 'zzz'], ['finance/monthly-ageing', 'zzz'], ['sales/salesmen', 'zzz']] as const) {
    await go(page, hash); await page.getByTestId('dt-search').first().fill(term)
    await expect(page.locator('main .empty-cell').first(), hash).toBeVisible({ timeout: 15_000 })
  }
  expect(errors).toEqual([]); await close()
})

test('On a phone: the search box and the pager fit', async ({ browser }) => {
  const { page, errors, close } = await as(browser, 'layla', { width: 390, height: 844 })
  for (const [hash, pre] of [['sales/delivery-notes', ''], ['reports/approvals', 'pa-tab-todo'], ['sales/returns', ''], ['settings/users', ''], ['settings/deleted', ''], ['inventory/count', '']] as const) {
    await go(page, hash); if (pre) await page.getByTestId(pre).click()
    const pager = page.getByTestId('grid-pager').first(); await expect(pager).toBeVisible({ timeout: 20_000 })
    await pager.scrollIntoViewIfNeeded()
    const over = await pager.evaluate(e => Math.max(e.getBoundingClientRect().right, e.lastElementChild!.getBoundingClientRect().right) - innerWidth)
    expect(over, hash).toBeLessThanOrEqual(1)
    await shot(page, `phone-${hash.replace('/', '-')}`)
  }
  expect(errors).toEqual([]); await close()
})
