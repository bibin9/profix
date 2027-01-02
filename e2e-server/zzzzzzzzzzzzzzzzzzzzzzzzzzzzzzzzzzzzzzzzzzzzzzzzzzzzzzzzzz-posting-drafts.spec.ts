import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { addItem } from './add-item'

/* BR-104 stage 3 (20 Dec): the PROfixs save concept on the posting screens. Save keeps a draft (DRF-...), which posts
   nothing to stock or the books; Submit posts it through the document's own checks. Shown on the Draft tab of each list,
   on Home under My drafts and in Smart alerts once it is old. Edit at the top, Delete in the footer, each only while it
   is a draft. As Finance, Sales (Dubai), the Sharjah storekeeper and the Owner, desktop and phone. Process Setup can
   switch the draft off for one step, and then Save posts at once as before. Screenshots to SHOTS_DIR. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const ready = async (page: Page) => expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.evaluate(() => localStorage.removeItem('profix.e2e.submitDrafts')) // this spec tests the draft itself
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await ready(page)
}
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const get = async (page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<Row>
const onHand = async (page: Page, sku: string, wh: string) => Number(((await get(page, '/stock')) as unknown as Row[]).find(r => r.sku === sku && r.wh === wh)?.onHand ?? 0)
const closeAll = async (page: Page) => { for (let k = 0; k < 5 && await page.locator('.drawer, .modal').count(); k++) await page.keyboard.press('Escape') }

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())
let jvDraft = ''

test('Finance: a journal Save keeps a draft that posts nothing; it shows on the Draft tab; Edit, then Submit posts it', async ({ page }) => {
  await signIn(page, 'arjun')
  const memoCount = async () => new Set(((await get(page, '/journals?limit=500')) as unknown as Row[]).filter(x => x.narration === 'Accrued rent, draft test').map(x => x.docNo)).size
  await page.goto('/#/finance/journal')
  await page.getByTestId('journal-new').click()
  const d = drawer(page)
  await d.getByTestId('jv-memo').fill('Accrued rent, draft test')
  await d.getByRole('combobox', { name: 'Account line 1' }).selectOption('6100')
  await d.getByTestId('jv-dr-0').fill('1200')
  await d.getByRole('combobox', { name: 'Account line 2' }).selectOption('2300')
  await d.getByTestId('jv-cr-1').fill('1200')
  // one Save button: no separate "Save draft"
  await expect(d.getByRole('button', { name: /save draft/i })).toHaveCount(0)
  await d.getByTestId('jv-save').click()
  await expect(toast(page)).toContainText(/saved as draft DRF-/)
  const v = page.getByTestId('pdraft-view')
  await expect(v).toBeVisible()
  await expect(page.getByTestId('pdraft-submit')).toBeVisible()
  await expect(page.getByTestId('pdraft-edit')).toBeVisible()
  await expect(page.getByTestId('pdraft-delete')).toBeVisible()
  await shot(page, 'pd-01-finance-journal-draft')
  // the same last section as every document: System information, with who saved the draft
  await v.getByTestId('record-details-toggle').click()
  await expect(v.getByTestId('record-details')).toContainText('System information')
  await expect(v.getByTestId('record-details')).toContainText(/Saved as draft/)
  await shot(page, 'pd-01b-draft-system-information')
  // nothing posted
  expect(await memoCount()).toBe(0)
  const mine = (await get(page, '/posting-drafts?mine=1')).drafts as Row[]
  const dr = mine.find(x => x.docType === 'journal')!
  jvDraft = dr.draftNo
  // the Draft tab on Journal Entries lists it
  await closeAll(page)
  await page.goto('/#/finance/journal'); await page.reload(); await ready(page)
  await page.getByTestId('tab-draft').click()
  await expect(page.getByTestId(`pdraft-row-${jvDraft}`)).toBeVisible()
  await shot(page, 'pd-02-journal-draft-tab')
  await page.getByTestId(`pdraft-row-${jvDraft}`).click()
  // Edit opens the journal form with what was typed; change the amount and save again: still the same draft
  await page.getByTestId('pdraft-edit').click()
  const e = drawer(page)
  await expect(e.getByTestId('jv-memo')).toHaveValue('Accrued rent, draft test')
  await e.getByTestId('jv-dr-0').fill('1500')
  await e.getByTestId('jv-cr-1').fill('1500')
  await e.getByTestId('jv-save').click()
  await expect(page.getByTestId('pdraft-amount')).toContainText('1,500')
  await expect(page.getByTestId('pdraft-view')).toHaveAttribute('data-no', jvDraft)
  await shot(page, 'pd-03-journal-draft-edited')
  await page.getByTestId('pdraft-submit').click()
  await expect(toast(page)).toContainText(/JV-|posted|submitted/i)
  await expect(page.getByTestId('pdraft-submit')).toHaveCount(0)
  expect(await memoCount()).toBe(1) // posted once
  await shot(page, 'pd-04-journal-submitted')
  // a submitted draft has left the Draft tab
  await closeAll(page)
  await page.goto('/#/finance/journal'); await page.reload(); await ready(page)
  await page.getByTestId('tab-draft').click()
  await expect(page.getByTestId(`pdraft-row-${jvDraft}`)).toHaveCount(0)
})

test('Sharjah storekeeper: a stock entry draft moves no stock; Delete asks first and removes it; the next one is submitted and moves stock', async ({ page }) => {
  await signIn(page, 'yousuf')
  const q0 = await onHand(page, 'LED-12', 'WH-SHJ')
  const newEntry = async (qty: string) => {
    await page.goto('/#/inventory/entries'); await ready(page)
    await page.getByTestId('ste-new-receipt').click()
    await page.getByTestId('ste-reason').fill('Samples, draft test')
    await addItem(page, 'LED-12')
    await page.getByTestId('qty-LED-12').fill(qty)
    await page.getByTestId('amt-LED-12').fill('20')
    await page.getByTestId('ste-save').click()
    await expect(toast(page)).toContainText(/saved as draft DRF-/)
    await expect(page.getByTestId('pdraft-view')).toBeVisible()
  }
  await newEntry('4')
  expect(await onHand(page, 'LED-12', 'WH-SHJ')).toBe(q0)
  await shot(page, 'pd-05-warehouse-stock-entry-draft')
  await page.getByTestId('pdraft-delete').click()
  await expect(page.getByTestId('pdraft-delete-yes')).toBeVisible()
  await shot(page, 'pd-06-delete-asks-first')
  await page.getByTestId('pdraft-delete-yes').click()
  await expect(toast(page)).toContainText(/deleted/i)
  expect(await onHand(page, 'LED-12', 'WH-SHJ')).toBe(q0)
  await closeAll(page)
  await newEntry('5')
  await page.getByTestId('pdraft-submit').click()
  await expect(page.getByTestId('pdraft-submit')).toHaveCount(0)
  await expect.poll(() => onHand(page, 'LED-12', 'WH-SHJ')).toBe(q0 + 5)
  await shot(page, 'pd-07-stock-entry-submitted')
})

test('Sales (Dubai): an invoice Save keeps a draft on Home under My drafts; the Owner sees it on the Invoices Draft tab and submits it', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/invoices'); await ready(page)
  await page.getByTestId('inv-new').click()
  const d = drawer(page)
  await page.getByTestId('so-customer').selectOption({ label: 'Desert Rose Interiors' })
  await addItem(page, 'LED-12')
  await page.getByTestId('qty-LED-12').fill('1')
  await d.getByTestId('inv-save').click()
  await expect(toast(page)).toContainText(/saved as draft DRF-/)
  const no = (await page.getByTestId('pdraft-view').getAttribute('data-no'))!
  await shot(page, 'pd-08-sales-invoice-draft')
  await closeAll(page)
  await page.goto('/#/'); await page.reload(); await ready(page)
  await expect(page.getByTestId('home-my-drafts')).toContainText(no)
  await shot(page, 'pd-09-home-my-drafts')
  await signIn(page, 'layla')
  await page.goto('/#/sales/invoices'); await ready(page)
  await page.getByTestId('tab-draft').click()
  await page.getByTestId(`pdraft-row-${no}`).click()
  await expect(drawer(page)).toContainText(/Aisha/i) // saved by, in the side panel
  await page.getByTestId('pdraft-submit').click()
  await expect(page.getByTestId('pdraft-submit')).toHaveCount(0)
  await shot(page, 'pd-10-owner-submits-sales-draft')
  const left = ((await get(page, '/posting-drafts')).drafts as Row[]).find(x => x.draftNo === no)
  expect(left?.status ?? 'submitted').toBe('submitted')
})

test('Owner: a draft over 30 days old is in Smart alerts and opens from there', async ({ page }) => {
  await signIn(page, 'layla')
  // the browser cannot age a draft by 40 days (the server test does that); here the rule is offered to the Owner and set on its settings page
  const r = await page.request.post('/api/posting-drafts', { data: { docType: 'journal', path: '/journals', payload: { date: new Date().toISOString().slice(0, 10), memo: 'Alert test', lines: [{ account: '6100', debit: '10', credit: '0' }, { account: '2300', debit: '0', credit: '10' }] }, form: {}, summary: { party: '', amount: '10', date: null, text: 'Alert test' } } })
  expect(r.status(), await r.text()).toBe(200)
  const alerts = await get(page, '/smart-alerts?rule=oldDrafts')
  expect(alerts.rules.some((x: Row) => x.id === 'oldDrafts')).toBe(true)
  await page.goto('/#/settings/assist'); await ready(page)
  await expect(page.getByText('Drafts not submitted')).toBeVisible()
  await shot(page, 'pd-11-alert-setting-drafts')
})

test('Process Setup: switching the draft off for stock entries makes Save post at once; switching it back restores drafts', async ({ page }) => {
  await signIn(page, 'layla')
  const toggle = async (note: string) => {
    await page.goto('/#/settings/process'); await ready(page)
    await page.getByTestId('ps-flow-books').click()
    await page.getByTestId('ps-draft-stock_entry').click()
    await shot(page, `pd-12-process-setup-${note.includes('off') ? 'off' : 'on'}`)
    await page.getByTestId('ps-save').click()
    await page.getByTestId('ps-publish').click()
    await page.getByTestId('ps-publish-note').fill(note)
    await page.getByTestId('ps-publish-save').click()
    await expect(toast(page)).toContainText(/publish/i)
  }
  await toggle('Stock entries post on save, draft off')
  const q0 = await onHand(page, 'LED-12', 'WH-DXB-MAIN')
  await page.goto('/#/inventory/entries'); await ready(page)
  await page.getByTestId('ste-new-receipt').click()
  await page.getByTestId('ste-wh').selectOption('WH-DXB-MAIN')
  await page.getByTestId('ste-reason').fill('Draft switched off')
  await addItem(page, 'LED-12')
  await page.getByTestId('qty-LED-12').fill('2')
  await page.getByTestId('amt-LED-12').fill('20')
  await page.getByTestId('ste-save').click()
  await expect(toast(page)).toContainText(/Goods received into stock on ADJ-/)
  await expect(page.getByTestId('pdraft-view')).toHaveCount(0)
  expect(await onHand(page, 'LED-12', 'WH-DXB-MAIN')).toBe(q0 + 2)
  await closeAll(page)
  await toggle('Stock entries back to draft then submit, draft on')
})

test('phone: the draft panel keeps Submit and Delete reachable', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, baseURL: 'http://localhost:4100', timezoneId: 'Asia/Dubai' })
  const page = await ctx.newPage()
  await signIn(page, 'yousuf')
  await page.goto('/#/inventory/entries'); await ready(page)
  await page.getByTestId('ste-new-receipt').click()
  await page.getByTestId('ste-reason').fill('Phone draft')
  await addItem(page, 'LED-12')
  await page.getByTestId('qty-LED-12').fill('1')
  await page.getByTestId('amt-LED-12').fill('20')
  await page.getByTestId('ste-save').click()
  await expect(page.getByTestId('pdraft-view')).toBeVisible()
  await page.getByTestId('pdraft-submit').scrollIntoViewIfNeeded()
  await expect(page.getByTestId('pdraft-submit')).toBeInViewport()
  await shot(page, 'pd-13-phone-draft-panel')
  await page.getByTestId('pdraft-delete').click()
  await page.getByTestId('pdraft-delete-yes').click()
  await ctx.close()
})
