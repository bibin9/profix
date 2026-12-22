import { test, expect, type Page } from '@playwright/test'

/* Workflow Studio Phase 1 put together (22 Dec): a document held before posting (1B) set up from the Documents list and
   decided in My Tasks (1C), with a group that needs 2 people and rules in a chosen order (1A). Layla (Owner) sets it up;
   Arjun (Finance) sends a journal; it is sent back, found under Returned to me, sent again, approved and posted; Yousuf
   (Warehouse), Aisha (Sales) and Mariam (HR) do not see it. The standard flow is put back. Screenshots go to SHOTS_DIR. */

const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(250); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.evaluate(() => localStorage.removeItem('profix.e2e.submitDrafts')) // this spec is about the draft that waits
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill('Profix-e2e-2026')
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const call = async (page: Page, path: string, data: object = {}, method: 'post' | 'put' = 'post') => { const r = await page.request[method]('/api' + path, { data }); expect(r.ok(), `${path}: ${await r.text()}`).toBe(true); return await r.json() as Row }
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<Row>
const tasks = async (page: Page, tab: string) => { await page.goto('/#/reports/approvals'); await page.reload(); await expect(page.getByTestId('proc-approvals')).toBeVisible(); await page.getByTestId(`pa-tab-${tab}`).click(); await expect(page.getByTestId(`pa-tab-${tab}`)).toHaveAttribute('aria-selected', 'true'); await expect(page.getByText('Loading…')).toHaveCount(0) }
const T = new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
const lines = [{ account: '6100', debit: '1500', credit: '0' }, { account: '1110', debit: '0', credit: '1500' }]
let NO = ''

test.describe.configure({ mode: 'serial', timeout: 40_000 })

test('Owner: Journal entry is in the Documents list; its rules are put in order and published', async ({ page }) => {
  await signIn(page, 'layla')
  const setup = await get(page, '/process/setup'), id = (n: string) => setup.users.find((u: Row) => u.name === n).id
  const group = (await call(page, '/process/groups', { name: `Journal pair ${Date.now() % 100000}`, members: [id('Layla Haddad'), id('Aisha Karim')] }, 'put')).id as string
  const rule = (rid: string, name: string, level: object) => ({ id: rid, name, gate: 'journal.post', active: true, conditions: {}, separate: true, levels: [{ name: '', need: 'any', roles: [], users: [], ...level }] })
  await call(page, '/process/templates/pt-books/draft', { definition: { approvals: [rule('jg', 'Two of the pair', { need: 'min', min: 2, groups: [group] }), rule('jo', 'Owner only', { roles: ['owner'] })] } }, 'put')
  await page.goto('/#/settings/process'); await page.reload()
  await page.getByTestId('ps-flow-books').click()
  for (const d of ['delivery', 'invoice', 'receipt', 'grn', 'bill', 'supplier_payment', 'journal', 'pdc', 'stock_entry', 'landed_cost']) await expect(page.getByTestId(`ps-doc-${d}`), d).toHaveCount(1)
  await page.getByTestId('ps-doc-journal').click()
  await page.getByTestId('ps-rule-Owner only-up').click()
  await expect(page.getByTestId('ps-rule-list').locator(':scope > li').first()).toContainText('Owner only')
  await shot(page, 'together-01-owner-journal-rules-in-order')
  await page.getByTestId('ps-panel-done').click()
  await page.getByTestId('ps-publish').click(); await page.getByTestId('ps-publish-note').fill('Owner first on journals'); await page.getByTestId('ps-publish-save').click()
  await expect(page.getByText('“Owner first on journals”')).toBeVisible()
})

test('Finance sends a journal; the Owner sends it back from My Tasks; it is under Returned to me and opens to be changed', async ({ page }) => {
  await signIn(page, 'arjun')
  const d = (await call(page, '/posting-drafts', { docType: 'journal', path: '/journals', payload: { branchId: 'BR-DXB', date: T, narration: 'Put together', lines }, form: {}, summary: { amount: '1500', date: T, text: 'Put together' } })).draft
  NO = d.draftNo
  await page.goto('/#/finance/journal'); await page.reload(); await page.getByTestId('tab-draft').click(); await page.getByTestId(`pdraft-row-${NO}`).click()
  await page.getByTestId('pdraft-submit').click()
  await expect(page.getByTestId('proc-box')).toHaveAttribute('data-status', 'pending')
  for (const who of ['aisha', 'yousuf', 'mariam']) {
    await signIn(page, who)
    expect(JSON.stringify(await get(page, '/approvals/tasks?box=all')), who).not.toContain(NO)
  }
  await signIn(page, 'layla'); await tasks(page, 'mine')
  await page.getByTestId('pa-doc').selectOption('Journal entry')
  await expect(page.getByTestId(`pa-row-${NO}`)).toHaveCount(1)
  await shot(page, 'together-02-owner-my-tasks-journal')
  // UAT 22 Dec: in a narrow window the buttons were cut off at the edge of the list and could not be reached
  const wide = page.viewportSize()!
  for (const width of [1440, 1219, 1024, 918, 800, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.waitForTimeout(150)
    for (const b of ['approve', 'back', 'reject', 'reassign']) {
      const at = page.getByTestId(`pa-${b}-${NO}`)
      // up and down only: a script can scroll a cut-off list sideways, a person cannot
      await at.evaluate(e => { e.scrollIntoView({ block: 'center' }); for (let p = e.parentElement; p; p = p.parentElement) p.scrollLeft = 0 })
      const reach = await at.evaluate(e => { const r = e.getBoundingClientRect(), p = (x: number) => { const h = document.elementFromPoint(x, r.top + r.height / 2); return !!h && e.contains(h) }; return p(r.left + 4) && p(r.right - 4) })
      expect(reach, `${b} at ${width}px`).toBe(true)
    }
    await shot(page, `together-02-width-${width}`)
  }
  await page.setViewportSize(wide)
  await page.getByTestId(`pa-back-${NO}`).click(); await page.getByTestId('pa-reason').fill('Name the building'); await page.getByTestId('pa-reason-save').click()
  await expect(page.getByTestId(`pa-row-${NO}`)).toHaveCount(0)
  await tasks(page, 'done'); await expect(page.getByTestId(`pa-row-${NO}`)).toContainText('Sent back')
  await signIn(page, 'arjun'); await tasks(page, 'returned')
  await expect(page.getByTestId(`pa-row-${NO}`)).toContainText('Name the building')
  await shot(page, 'together-03-finance-returned-to-me')
  await page.getByTestId(`pa-fix-${NO}`).click()
  await expect(page.getByTestId('pdraft-view')).toHaveAttribute('data-no', NO); await expect(page.getByTestId('pdraft-edit')).toBeVisible()
  await shot(page, 'together-04-finance-opens-the-draft')
  await page.getByTestId('pdraft-submit').click()
  await expect(page.getByTestId('proc-box')).toHaveAttribute('data-status', 'pending')
  await tasks(page, 'returned'); await expect(page.getByTestId(`pa-row-${NO}`)).toHaveCount(0)
})

test('approved in My Tasks, then posted once; it leaves nothing waiting; the standard flow is back', async ({ page }) => {
  await signIn(page, 'layla'); await tasks(page, 'mine')
  await page.getByTestId(`pa-approve-${NO}`).click()
  await expect(page.getByTestId(`pa-row-${NO}`)).toHaveCount(0)
  await signIn(page, 'arjun'); await tasks(page, 'sent')
  await page.getByTestId(`pa-open-${NO}`).first().click()
  await expect(page.getByTestId('pdraft-submit')).toHaveText(/Post/)
  await page.getByTestId('pdraft-submit').click()
  await expect(page.locator('.toast').last()).toContainText(/posted from draft/)
  const made = (await get(page, '/journals?limit=500') as unknown as Row[]).filter(x => x.narration === 'Put together')
  expect(new Set(made.map(x => x.docNo)).size).toBe(1)
  // the row of a posted draft still opens without an error
  await tasks(page, 'sent'); await expect(page.getByTestId(`pa-row-${NO}`).first()).toContainText('Approved')
  await shot(page, 'together-05-finance-sent-by-me-posted')
  await page.getByTestId(`pa-open-${NO}`).first().click(); await page.waitForTimeout(500)
  await shot(page, 'together-06-finance-opens-posted')
  await signIn(page, 'layla')
  await call(page, '/process/templates/pt-books/draft', { definition: {} }, 'put'); await call(page, '/process/templates/pt-books/publish', { note: 'browser test' })
})

test('Stock Count in a narrow window: the last columns can be scrolled to', async ({ page }) => {
  await signIn(page, 'yousuf')
  await page.setViewportSize({ width: 918, height: 900 })
  await page.goto('/#/inventory/count')
  const card = page.locator('main .table-card:has(> table.line-table)')
  await expect(card).toBeVisible()
  expect(await card.evaluate(c => c.scrollWidth <= c.clientWidth || getComputedStyle(c).overflowX === 'auto')).toBe(true)
  await card.evaluate(c => { c.scrollLeft = c.scrollWidth })
  await page.waitForTimeout(500)
  await shot(page, 'together-07-stock-count-narrow')
})
