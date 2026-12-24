import { test, expect, type APIRequestContext, type Page } from '@playwright/test'

/* CRM stage 2e: what came of an activity books the next follow-up (the company's own list under CRM Settings), and open
   activities are given to someone else, one or many, with who had them in the history. Screenshots go to CRM_SHOTS. */
const PW = 'Profix-e2e-2026', DIR = process.env.CRM_SHOTS, T = String(Date.now() % 100000).padStart(5, '0')
let n = 100
const shot = async (page: Page, name: string) => { n++; if (DIR) { await page.waitForTimeout(350); await page.screenshot({ path: `${DIR}/${n}-${name}.png` }) } }
const toast = (page: Page) => page.locator('.toast').last()
const day = (k: number) => new Date(Date.now() + 4 * 3600e3 + k * 86400e3).toISOString().slice(0, 10)
async function signIn(page: Page, who: string) {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const go = async (page: Page, hash: string) => { await page.goto('/#/' + hash); await page.reload(); await expect(page.locator('h1').first()).toBeVisible() }
interface A { id: string; no: string; subject: string; type: string; due: string; status: string; owner: string; outcome: string | null; relId: string }
test.describe.configure({ mode: 'serial' })
let api: APIRequestContext, aisha = '', lead = { id: '', no: '' }, first: object[] = []
const acts = async (subject: string) => ((await (await api.get('/api/activities')).json()) as A[]).filter(a => a.subject === subject)
const post = async (u: string, data: object) => { const r = await api.post(`/api${u}`, { data }); expect(r.ok(), await r.text()).toBeTruthy(); return r.json() }
const book = (subject: string, more: object = {}) => post('/activities', { type: 'Call', subject, due: day(0), ownerId: aisha, related: { kind: 'lead', id: lead.id }, ...more }) as Promise<A>
const search = (page: Page, no: string) => page.getByTestId('act-list').locator('tr', { hasText: no })
test.beforeAll(async ({ playwright }) => {
  api = await playwright.request.newContext({ baseURL: 'http://localhost:4100' }); await api.post('/api/auth/login', { data: { email: 'layla@marwacoast.example', password: PW } })
  const setup = await (await api.get('/api/crm-setup')).json(); aisha = setup.people.find((p: { name: string }) => p.name === 'Aisha Karim').id; first = setup.outcomes
  lead = await post('/leads', { name: `Omar ${T}`, company: `Harbour Fitout ${T}`, email: `o${T}@harbour.example`, source: 'Website', ownerId: aisha })
})
test.afterAll(async () => { await api.put('/api/crm-setup/outcomes', { data: { outcomes: first } }); await api.dispose() })

test('owner: sets what may come of an activity and the follow-up it books', async ({ page }) => {
  await signIn(page, 'layla'); await go(page, 'crm/settings'); await page.getByTestId('crm-tab-outcomes').click()
  await expect(page.getByTestId('out-row-0').locator('input').first()).toHaveValue('Interested'); await expect(page.getByTestId('out-unsaved')).toHaveCount(0); await shot(page, 'owner-outcomes')
  await page.getByTestId('out-add').click(); await expect(page.getByTestId('out-save')).toBeDisabled()
  const i = first.length
  await page.getByTestId(`out-label-${i}`).fill('Wants samples'); await page.getByTestId(`out-next-${i}`).selectOption('Visit'); await page.getByTestId(`out-days-${i}`).fill('2')
  await expect(page.getByTestId('out-save')).toBeDisabled(); await page.getByTestId(`out-subject-${i}`).fill('Take samples to the site'); await shot(page, 'owner-new-outcome')
  await page.getByTestId('out-save').click(); await expect(toast(page)).toContainText('Activity outcomes saved'); await expect(page.getByTestId('out-unsaved')).toHaveCount(0)
  await page.reload(); await page.getByTestId('crm-tab-outcomes').click(); await expect(page.getByTestId(`out-label-${i}`)).toHaveValue('Wants samples')
})

test('sales: marks a call done, the outcome fills in the next step, and it is booked', async ({ page }) => {
  const a = await book(`First call ${T}`)
  await signIn(page, 'aisha'); await go(page, 'crm/my-work')
  await page.getByTestId(`mw-done-${a.no}`).click(); await page.getByTestId('act-done-picks').getByText('Wants samples').click()
  await expect(page.getByTestId('act-done-next')).toBeChecked(); await expect(page.getByTestId('act-done-next-type')).toHaveValue('Visit'); await expect(page.getByTestId('act-done-next-due')).toHaveValue(day(2)); await expect(page.getByTestId('act-done-next-subject')).toHaveValue('Take samples to the site')
  // one with no follow-up takes the tick away; picked twice it is not picked
  await page.getByTestId('act-done-pick-not-interested').click(); await expect(page.getByTestId('act-done-next')).not.toBeChecked()
  await page.getByTestId('act-done-pick-not-interested').click(); await expect(page.getByTestId('act-done-pick-not-interested')).toHaveAttribute('aria-pressed', 'false')
  await page.getByTestId('act-done-picks').getByText('Wants samples').click(); await page.getByTestId('act-done-outcome').fill('six downlights'); await shot(page, 'sales-outcome-fills-next-step')
  await page.getByTestId('act-done-save').click(); await expect(toast(page)).toContainText('Next follow-up scheduled')
  expect((await acts(a.subject))[0]).toMatchObject({ status: 'Done', outcome: 'Wants samples: six downlights' })
  const next = (await acts('Take samples to the site')).filter(x => x.relId === lead.id); expect(next).toHaveLength(1); expect(next[0]).toMatchObject({ type: 'Visit', due: day(2), owner: 'Aisha Karim', status: 'Open' })
})

test('sales: a call logged afterwards books its next step too, and the person may change it', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, 'crm/leads'); await page.getByTestId('lead-filter').fill(`Harbour Fitout ${T}`); await page.getByTestId('lead-list').getByText(`Harbour Fitout ${T}`).first().click()
  await page.getByTestId('ap-call').click(); await page.getByTestId('act-subject').fill(`Asked the price ${T}`); await page.getByTestId('act-done').check()
  await page.getByTestId('act-pick-wants-quote').click(); await expect(page.getByTestId('act-next-subject')).toHaveValue('Send the quotation')
  await page.getByTestId('act-next-due').fill(day(4)); await page.getByTestId('act-next').scrollIntoViewIfNeeded(); await shot(page, 'sales-log-call-with-next-step')
  await page.getByTestId('act-save').click(); await expect(toast(page)).toContainText('logged')
  expect((await acts('Send the quotation')).filter(x => x.relId === lead.id)).toMatchObject([{ type: 'Task', due: day(4) }])
  // a role that keeps the owner in its branch may hand over; the lead shows both in its panel
  await expect(page.getByTestId('ap-list-lead')).toContainText('Send the quotation')
})

test('owner: gives one activity, then several, to someone else; done ones cannot be ticked; the history says who had it', async ({ page }) => {
  const [a, b, c] = [await book(`Hand one ${T}`), await book(`Hand two ${T}`), await book(`Hand three ${T}`)]
  await signIn(page, 'layla'); await go(page, 'crm/activities'); await page.getByTestId('act-tab-Today').click()
  await search(page, a.subject).hover(); const more = search(page, a.subject).getByTestId('row-more'); if (await more.isVisible()) await more.click()
  await search(page, a.subject).getByRole('button', { name: /Hand over/ }).click()
  await expect(page.getByTestId('hand-over')).toContainText('Now with Aisha Karim'); await expect(page.getByTestId('hand-over-save')).toBeDisabled()
  await page.getByTestId('hand-over-who').selectOption({ label: 'Layla Haddad' }).catch(async () => { await page.getByTestId('hand-over-who').selectOption({ index: 2 }) })
  await page.getByTestId('hand-over-reason').fill('On leave until Sunday'); await shot(page, 'owner-hand-over-one')
  await page.getByTestId('hand-over-save').click(); await expect(page.getByTestId('hand-over')).toHaveCount(0)
  const got = (await acts(a.subject))[0]!; expect(got.owner).not.toBe('Aisha Karim')
  await page.getByTestId('act-select').click()
  for (const x of [b, c]) await search(page, x.subject).getByRole('checkbox').check()
  await shot(page, 'owner-several-ticked'); await page.getByTestId('act-hand-over').click(); await expect(page.getByTestId('hand-over')).toContainText('2 activities')
  await page.getByTestId('hand-over-who').selectOption({ label: got.owner }); await page.getByTestId('hand-over-save').click(); await expect(toast(page)).toContainText('2')
  for (const x of [b, c]) expect((await acts(x.subject))[0]!.owner).toBe(got.owner)
  await page.getByTestId('act-tab-Done').click(); await expect(page.getByTestId('act-list').locator('tbody').getByRole('checkbox')).toHaveCount(0)
  await page.getByTestId('act-tab-Today').click(); await search(page, a.subject).hover(); if (await more.isVisible()) await more.click()
  await search(page, a.subject).getByRole('button', { name: /^Edit/ }).click()
  await expect(page.getByRole('dialog')).toContainText('Given to someone else'); await expect(page.getByRole('dialog')).toContainText('On leave until Sunday'); await page.getByText('Given to someone else').scrollIntoViewIfNeeded(); await shot(page, 'owner-who-had-it')
})

test('sales: the change of owner shows on the lead; settings are closed to sales; warehouse has no CRM', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, 'crm/settings'); await expect(page.getByTestId('crm-tab-outcomes')).toHaveCount(0)
  expect((await api.post('/api/leads/bulk', { data: { ids: [lead.id], ownerId: aisha, campaignId: null } })).ok()).toBeTruthy()
  await go(page, 'crm/leads'); await page.getByTestId('lead-filter').fill(`Harbour Fitout ${T}`); await page.getByTestId('lead-list').getByText(`Harbour Fitout ${T}`).first().click()
  await expect(page.getByRole('dialog')).toContainText('History'); await page.getByRole('dialog').getByText('History').last().scrollIntoViewIfNeeded(); await shot(page, 'sales-lead-history')
  await signIn(page, 'yousuf'); await page.goto('/#/crm/activities'); await expect(page.getByTestId('act-list')).toHaveCount(0)
})

test('Arabic and a phone: the outcomes are read and fit', async ({ page }) => {
  const a = await book(`Phone call ${T}`)
  await page.setViewportSize({ width: 390, height: 844 }); await signIn(page, 'layla'); await go(page, 'crm/activities'); await page.getByTestId('act-tab-Today').click()
  await page.evaluate(() => { const p = JSON.parse(localStorage.getItem('qanat.prefs') ?? '{}'); localStorage.setItem('qanat.prefs', JSON.stringify({ ...p, lang: 'ar' })) }); await page.reload()
  await page.goto('/#/crm/leads'); await page.reload(); await page.getByTestId('lead-filter').fill(`Harbour Fitout ${T}`); await page.getByTestId('lead-list').getByText(`Harbour Fitout ${T}`).first().click()
  await page.getByTestId(`ap-done-${a.no}`).click(); await page.getByTestId('act-done-pick-no-answer').click(); await expect(page.getByTestId('act-done-picks')).toContainText('لم يرد'); await page.getByTestId('act-done-picks').scrollIntoViewIfNeeded(); await shot(page, 'phone-arabic-outcome')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
})
