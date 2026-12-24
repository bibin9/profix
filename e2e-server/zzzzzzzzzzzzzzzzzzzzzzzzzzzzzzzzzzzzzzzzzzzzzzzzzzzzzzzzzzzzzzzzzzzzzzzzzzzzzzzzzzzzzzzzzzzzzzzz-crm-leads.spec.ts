import { test, expect, type APIRequestContext, type Page } from '@playwright/test'

/* CRM stage 1, leads: products of interest and a first call, the warning on a double, "+ New campaign" from the lead, a sheet
   checked row by row, many leads changed together, merging, converting with the products, as sales, the owner and the roles
   without CRM rights. Screenshots go to CRM_SHOTS when set. */
const PW = 'Profix-e2e-2026', DIR = process.env.CRM_SHOTS, T = String(Date.now() % 100000).padStart(5, '0')
let n = 0
const shot = async (page: Page, name: string) => { n++; if (DIR) { await page.waitForTimeout(300); await page.screenshot({ path: `${DIR}/${String(n).padStart(2, '0')}-${name}.png` }) } }
const toast = (page: Page) => page.locator('.toast').last()
const get = async <X,>(page: Page, path: string) => (await page.request.get('/api' + path)).json() as Promise<X>
async function signIn(page: Page, who: string) {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const go = async (page: Page, hash: string) => { await page.goto('/#/' + hash); await expect(page.locator('h1').first()).toBeVisible() }
const pick = async (page: Page, testid: string, value: string) => page.getByTestId(testid).selectOption(value)
interface L { id: string; no: string; name: string; status: string; owner: string; campaignId: string | null; items: { sku: string; qty: number }[]; mergedFrom: { no: string }[] }
const lead = async (page: Page, name: string) => (await get<L[]>(page, '/leads')).find(l => l.name === name)
test.describe.configure({ mode: 'serial' })
let api: APIRequestContext
test.beforeAll(async ({ playwright }) => { api = await playwright.request.newContext({ baseURL: 'http://localhost:4100' }); await api.post('/api/auth/login', { data: { email: 'layla@marwacoast.example', password: PW } }) })
test.afterAll(async () => { await api.dispose() })
const make = async (data: object) => { const r = await api.post('/api/leads', { data: { source: 'Website', ...data } }); expect(r.ok(), await r.text()).toBe(true); return await r.json() as L }

test('sales: a new lead with products and a first call; "+ New campaign" keeps what was typed', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, 'crm/leads')
  await page.getByTestId('lead-new').click()
  await page.getByTestId('lead-name').fill(`Mona Saif ${T}`); await page.getByTestId('lead-company').fill(`Pearl Marina Fitout ${T} LLC`)
  await page.getByTestId('lead-phone').fill(`+971 50 41${T}`); await page.getByTestId('lead-trn').fill(`1001234${T}003`.slice(0, 15)); await page.getByTestId('lead-value').fill('18000')
  await page.getByTestId('lead-item-add').click(); await pick(page, 'lead-item-0', 'LED-12'); await page.getByTestId('lead-item-qty-0').fill('40'); await page.getByTestId('lead-item-note-0').fill('for the lobby')
  await page.getByTestId('lead-followup').fill('2027-01-20')
  await pick(page, 'lead-campaign', '__new__')
  await expect(page.getByTestId('cmp-form')).toBeVisible()
  await page.getByTestId('cmp-name').fill(`Marina expo ${T}`); await page.getByTestId('cmp-budget').fill('5000')
  await shot(page, 'sales-new-lead-new-campaign-popup')
  await page.getByTestId('cmp-save').click()
  await expect(page.getByTestId('lead-campaign').locator('option:checked')).toHaveText(`Marina expo ${T}`)
  await expect(page.getByTestId('lead-name')).toHaveValue(`Mona Saif ${T}`)
  await expect(page.getByTestId('lead-item-qty-0')).toHaveValue('40')
  await shot(page, 'sales-new-lead-filled')
  await page.getByTestId('lead-save').click()
  await expect(page.getByTestId('lead-products')).toContainText('for the lobby')
  await expect(page.getByTestId('ap-list-lead')).toContainText(`Follow up with Mona Saif ${T}`)
  await shot(page, 'sales-lead-with-products-and-call')
  // edit keeps the products and offers no first follow-up
  await page.getByTestId('lead-edit').click(); await expect(page.getByTestId('lead-followup')).toHaveCount(0); await expect(page.getByTestId('lead-item-qty-0')).toHaveValue('40')
})

test('a double: the same mobile stops, a similar company only warns', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, 'crm/leads'); await page.getByTestId('lead-new').click()
  await page.getByTestId('lead-name').fill('Someone Else'); await page.getByTestId('lead-phone').fill(`05041${T}`)
  await expect(page.getByTestId('lead-twin-stop')).toContainText(`Mona Saif ${T}`)
  await shot(page, 'sales-double-mobile-stopped')
  await page.getByTestId('lead-save').click(); await expect(toast(page)).toContainText('is already lead')
  await page.getByTestId('lead-phone').fill(`+971 50 42${T}`); await page.getByTestId('lead-company').fill(`pearl marina fitout ${T}`)
  await expect(page.getByTestId('lead-twin-similar')).toContainText('Looks like')
  await shot(page, 'sales-similar-company-warned')
  await page.getByTestId('lead-save').click(); await expect(page.getByTestId('lead-score')).toBeVisible()
})

test('import: every row\'s error shows before anything is saved, then the good rows go in', async ({ page }) => {
  await signIn(page, 'aisha'); await go(page, 'crm/leads'); await page.getByTestId('lead-import').click()
  const csv = ['Lead list from the expo', 'Full name,Company name,Mobile No,Email,Source,Products,Est value,Shoe size',
    `Ravi Expo ${T},Expo One,+971 55 51${T},,Exhibition,LED-12,"12,500",42`, `Copy Row,Expo One,055 51${T},,Exhibition,,,`, `Bad Row ${T},Expo Two,,not-an-email,Moon,NOPE-1,lots,`, 'No Contact,,,,,,,', `Lina Expo ${T},,,lina${T}@expo.example,,,,`].join('\n')
  const before = (await get<L[]>(page, '/leads')).length
  await page.getByTestId('li-file').setInputFiles({ name: 'expo.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
  await expect(page.getByTestId('li-counts')).toContainText('2 ready'); await expect(page.getByTestId('li-counts')).toContainText('3 with errors')
  await expect(page.getByTestId('li-rows')).toContainText('is the same as row 3'); await expect(page.getByTestId('li-rows')).toContainText('is not one of Website'); await expect(page.getByTestId('li-unknown')).toContainText('Shoe size')
  await shot(page, 'sales-import-errors-per-row')
  expect((await get<L[]>(page, '/leads')).length).toBe(before)
  await page.getByTestId('li-show-all').click(); await shot(page, 'sales-import-all-rows')
  await page.getByTestId('li-run').click()
  await expect(page.getByTestId('li-saved')).toContainText('2 leads added'); await expect(page.getByTestId('li-run')).toHaveCount(0)
  await shot(page, 'sales-import-done')
  expect((await get<L[]>(page, '/leads')).length).toBe(before + 2)
  await page.getByTestId('li-done').click(); await page.getByTestId('lead-filter').fill(`Expo ${T}`); await expect(page.getByTestId('lead-list')).toContainText(`Ravi Expo ${T}`)
})

test('owner: owner, status and campaign of several leads together; a converted lead cannot be ticked', async ({ page }) => {
  const a = await make({ name: `Bulk A ${T}`, phone: `+971 52 61${T}` }), b = await make({ name: `Bulk B ${T}`, phone: `+971 52 62${T}`, followUp: '2027-01-22' }), c = await make({ name: `Bulk C ${T}`, phone: `+971 52 63${T}` })
  expect((await api.post(`/api/leads/${c.id}/convert`, { data: {} })).ok()).toBe(true)
  await signIn(page, 'layla'); await go(page, 'crm/leads'); await page.getByTestId('lead-tab-All').click(); await page.getByTestId('lead-filter').fill(`Bulk`)
  await expect(page.getByTestId('lead-list')).toContainText(c.no)
  await expect(page.getByTestId('lead-bulk-owner')).toHaveCount(0)
  await page.getByTestId('lead-select').click()
  await expect(page.getByTestId('lead-list').locator('tbody input[type=checkbox]')).toHaveCount(2)
  for (const x of [a, b]) await page.getByTestId('lead-list').locator('tr', { hasText: x.no }).locator('input[type=checkbox]').check()
  await page.getByTestId('lead-bulk-owner').click(); await expect(page.getByTestId('lead-bulk-save')).toBeDisabled()
  await page.getByTestId('lead-bulk-owner-pick').selectOption({ label: 'Aisha Karim' }); await shot(page, 'owner-bulk-change-owner')
  await page.getByTestId('lead-bulk-save').click(); await expect(toast(page)).toContainText('2 records changed')
  expect((await lead(page, a.name))!.owner).toBe('Aisha Karim')
  for (const x of [a, b]) await page.getByTestId('lead-list').locator('tr', { hasText: x.no }).locator('input[type=checkbox]').check()
  await page.getByTestId('lead-bulk-status').click(); await pick(page, 'lead-bulk-status-pick', 'Unqualified'); await expect(page.getByTestId('lead-bulk-save')).toBeDisabled()
  await page.getByTestId('lead-bulk-reason').fill('Only buys abroad'); await shot(page, 'owner-bulk-not-qualified'); await page.getByTestId('lead-bulk-save').click()
  await expect.poll(async () => (await lead(page, b.name))!.status).toBe('Unqualified')
})

test('owner: merge a double; its number opens the lead that stayed', async ({ page }) => {
  const keep = await make({ name: `Kept Person ${T}`, company: 'First Co', email: `kept${T}@m.example` }), gone = await make({ name: `Double Person ${T}`, company: 'Second Co', phone: `+971 56 71${T}`, followUp: '2027-01-25', estValue: 7000 })
  await signIn(page, 'layla'); await go(page, 'crm/leads'); await page.getByTestId('lead-filter').fill(keep.no); await page.getByTestId('lead-list').locator('tr', { hasText: keep.no }).click()
  await page.getByTestId('lead-merge').click(); await expect(page.getByTestId('merge-save')).toHaveCount(0)
  await pick(page, 'merge-other', gone.id); await page.getByTestId('merge-company-other').check(); await shot(page, 'owner-merge-choose')
  await page.getByTestId('merge-save').click(); await expect(toast(page)).toContainText(`merged into ${keep.no}`)
  await expect(page.locator('.drawer').last()).toContainText('Second Co'); await expect(page.locator('.drawer').last()).toContainText(gone.no); await expect(page.getByTestId('ap-list-lead')).toContainText('Follow up with Double Person')
  await shot(page, 'owner-merged-lead')
  expect(await lead(page, gone.name)).toBeUndefined()
  // opened by the old id (a link kept from before): the lead that stayed
  await page.goto('about:blank'); await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'lead', id: gone.id }))}#/crm/leads`); await expect(page.locator('.drawer').last()).toContainText(keep.no)
})

test('sales: convert a person with the products on the deal; Convert goes away', async ({ page }) => {
  await signIn(page, 'aisha')
  const l = await make({ name: `Hind Saleh ${T}`, partyType: 'individual', phone: `+971 58 81${T}`, items: [{ sku: 'LED-12', qty: 10 }], branchId: 'BR-DXB' })
  await go(page, 'crm/leads'); await page.getByTestId('lead-filter').fill(l.no); await page.getByTestId('lead-list').locator('tr', { hasText: l.no }).click()
  await page.getByTestId('lead-convert').click(); await expect(page.getByTestId('conv-items')).toBeChecked(); await expect(page.getByTestId('conv-amount')).toHaveCount(0)
  await shot(page, 'sales-convert-with-products')
  await page.getByTestId('conv-save').click(); await expect(toast(page)).toContainText('converted')
  await shot(page, 'sales-converted-customer')
  const d = (await get<{ customerId: string; lines: { sku: string; qty: string }[] }[]>(page, '/deals')).find(x => x.lines.some(y => y.sku === 'LED-12' && Number(y.qty) === 10))
  expect(d).toBeTruthy()
  await go(page, 'crm/leads'); await page.getByTestId('lead-tab-All').click(); await page.getByTestId('lead-filter').fill(l.no); await page.getByTestId('lead-list').locator('tr', { hasText: l.no }).click()
  await expect(page.getByTestId('lead-convert')).toHaveCount(0); await expect(page.getByTestId('lead-merge')).toHaveCount(0); await expect(page.getByTestId('lead-edit')).toHaveCount(0)
})

test('finance, warehouse and HR: no new lead, import or bulk change', async ({ page }) => {
  for (const who of ['arjun', 'yousuf', 'mariam']) {
    await signIn(page, who); await page.goto('/#/crm/leads'); await page.waitForTimeout(800)
    for (const id of ['lead-new', 'lead-import', 'lead-select']) await expect(page.getByTestId(id), `${who} ${id}`).toHaveCount(0)
    expect((await page.request.post('/api/leads/import', { data: { rows: [{ line: 2, values: { name: 'x', phone: '0501112222' } }], save: true } })).status(), who).toBe(403)
    expect((await page.request.post('/api/leads/bulk', { data: { ids: ['x'], status: 'New' } })).status(), who).toBe(403)
    await shot(page, `${who}-leads`)
  }
})
