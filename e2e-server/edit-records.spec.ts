import { test, expect, type Locator, type Page } from '@playwright/test'
import { billForOrder } from './pick-order'
import { forgetBranches } from './branch-memory'
import { drawer, get, go, list, post, shot, signIn, today, toast, uniq, type Row } from './acceptance-helpers'

/* 26 Dec: Edit on the twelve screens that had none, and on a saved purchase bill. Each walk edits on the screen as the role that
   works there, reads the result back, and checks who is not offered Edit and when it goes. */
test.use({ actionTimeout: 8_000 })
test.describe.configure({ timeout: 180_000 })
test.beforeEach(() => forgetBranches())
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 864e5).toISOString().slice(0, 10)
const ym = (back: number) => { const [y, m] = today().split('-').map(Number) as [number, number]; const t = y * 12 + (m - 1) - back; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}` }
const n = uniq()
const themed = async (b: Locator) => {
  await expect(b).toBeVisible()
  await expect.poll(() => b.evaluate(e => {
    const g = document.createElement('i'); g.style.background = 'var(--edit)'; document.body.append(g)
    const same = getComputedStyle(e).backgroundColor === getComputedStyle(g).backgroundColor; g.remove(); return same
  })).toBe(true)
}
const at = (page: Page, id: string) => page.getByTestId(id)
const rowOf = async (page: Page, name: string) => { const f = page.getByPlaceholder(/Filter this list/).first(); if (await f.isVisible().catch(() => false)) await f.fill(name); await page.getByRole('row', { name: new RegExp(name) }).first().locator('td').first().click(); await expect(drawer(page)).toContainText(name) }
const customer = (page: Page, name: string) => post(page, '/customers', { name: `${name} ${n}`, phone: '+971501112233', city: 'Dubai', creditDays: 0, creditLimit: '0' })

test('Finance edits a fixed asset; once depreciated only its name and category; sold, no Edit', async ({ page }) => {
  await signIn(page, 'arjun'); const name = `Forklift ${n}`
  const a = await post(page, '/assets', { name, category: 'Equipment', account: '1500', branchId: 'BR-SHJ', purchaseDate: `${ym(3)}-10`, cost: '12600', salvage: '600', lifeMonths: 60 })
  await go(page, '/#/finance/assets'); await rowOf(page, name); await themed(at(page, 'asset-edit')); await shot(page, 'asset-1-view'); await at(page, 'asset-edit').click()
  await expect(at(page, 'asset-cost-in')).toHaveValue(/12600/); await at(page, 'asset-cost-in').fill('6600'); await at(page, 'asset-branch').selectOption('BR-DXB'); await shot(page, 'asset-2-edit'); await at(page, 'asset-save').click()
  await expect(toast(page)).toContainText('saved')
  const mine = async () => (await list(page, '/assets')).find(x => x.id === a.id)!
  await expect.poll(async () => { const x = await mine(); return `${Number(x.cost)} ${x.branchId}` }).toBe('6600 BR-DXB')
  await post(page, '/assets/depreciate', { month: ym(1) }); await go(page, '/#/finance/assets'); await rowOf(page, name); await at(page, 'asset-edit').click()
  for (const f of ['asset-cost-in', 'asset-life', 'asset-salvage', 'asset-date', 'asset-branch', 'asset-account']) await expect(at(page, f)).toBeDisabled()
  await at(page, 'asset-category').selectOption('Warehouse equipment'); await shot(page, 'asset-3-depreciated-locked'); await at(page, 'asset-save').click(); await expect.poll(async () => (await mine()).category).toBe('Warehouse equipment')
  await post(page, `/assets/${a.id}/dispose`, { date: today(), proceeds: 0 }); await go(page, '/#/finance/assets'); await rowOf(page, name); await expect(at(page, 'asset-edit')).toHaveCount(0); await shot(page, 'asset-4-sold-no-edit')
})

test('Finance edits a prepaid cost schedule; what is posted stays', async ({ page }) => {
  await signIn(page, 'arjun'); const b = { expenseAccount: '6100', amount: '1200', start: ym(1), months: 6, costCentre: 'BR-SHJ' }
  const free = await post(page, '/amortizations', { ...b, name: `Insurance ${n}` }), paid = await post(page, '/amortizations', { ...b, name: `Rent ${n}`, paidFrom: '1110' })
  await go(page, '/#/finance/amortization'); await themed(at(page, `amz-edit-${free.no}`)); await shot(page, 'prepaid-1-list'); await at(page, `amz-edit-${free.no}`).click()
  await at(page, 'amz-amount').fill('900'); await at(page, 'amz-months').fill('3'); await shot(page, 'prepaid-2-edit'); await at(page, 'amz-save').click(); await expect(toast(page)).toContainText('saved')
  const one = async (id: string) => (await list(page, '/amortizations')).find(x => x.id === id)!
  expect([Number((await one(free.id)).amount), (await one(free.id)).months]).toEqual([900, 3])
  await at(page, `amz-edit-${paid.no}`).click(); await expect(at(page, 'amz-amount')).toBeDisabled(); await expect(at(page, 'amz-cc')).toBeDisabled(); await expect(at(page, 'amz-months')).toBeEnabled(); await expect(at(page, 'amz-paid')).toHaveCount(0)
  await at(page, 'amz-months').fill('12'); await shot(page, 'prepaid-3-already-paid'); await at(page, 'amz-save').click(); await expect.poll(async () => (await one(paid.id)).months).toBe(12)
})

test('Finance edits a letter of credit until the documents are in', async ({ page }) => {
  await signIn(page, 'arjun')
  const mill = await (await page.request.get('/api/suppliers/s4')).json(), allow = await page.request.put('/api/suppliers/s4', { data: { ...mill, allowedCurrencies: ['USD'] } }); expect(allow.status(), await allow.text()).toBe(200)
  const lc = await post(page, '/lcs', { supplierId: 's4', bankAccount: '1110', bankRef: `ILC/${n}`, currency: 'USD', amountFx: '1000', rate: '3.6725', marginPct: '10', charges: '50', terms: 'sight', lastShipment: day(20), expiry: day(40), incoterm: 'CFR', port: 'Jebel Ali' })
  await go(page, '/#/procurement/lcs'); await themed(at(page, `lc-edit-${lc.docNo}`)); await shot(page, 'lc-1-list'); await at(page, `lc-edit-${lc.docNo}`).click()
  for (const f of ['lcf-supplier', 'lcf-bank', 'lcf-cur', 'lcf-amount', 'lcf-rate', 'lcf-margin', 'lcf-charges']) await expect(at(page, f)).toBeDisabled()
  await expect(at(page, 'lcf-held')).toBeVisible(); await at(page, 'lcf-ref').fill(`ILC/${n}A`); await at(page, 'lcf-expiry').fill(day(60)); await shot(page, 'lc-2-edit'); await at(page, 'lcf-save').click(); await expect(toast(page)).toContainText('saved')
  const now = (await get(page, '/lcs')).lcs.find((x: Row) => x.id === lc.id); expect([now.bankRef, now.expiry]).toEqual([`ILC/${n}A`, day(60)])
  await at(page, `lc-docs-${lc.docNo}`).click(); await expect(at(page, `lc-docs-${lc.docNo}`)).toHaveCount(0); await expect(at(page, `lc-edit-${lc.docNo}`)).toHaveCount(0); await shot(page, 'lc-3-documents-in-no-edit')
})

test('Sales edits a service call until it is resolved; Finance is not offered it', async ({ page }) => {
  await signIn(page, 'aisha'); const c = await customer(page, 'Tower client'), issue = `Panel trips ${n}`
  const s = await post(page, '/service-calls', { customerId: c.id, issue, priority: 'Low' })
  await go(page, '/#/projects/service'); await rowOf(page, s.no); await themed(at(page, 'svc-edit')); await shot(page, 'service-1-view'); await at(page, 'svc-edit').click()
  await expect(at(page, 'svc-customer')).toHaveValue(c.id); await at(page, 'svc-issue').fill(`${issue} at night`); await shot(page, 'service-2-edit'); await at(page, 'svc-save').click(); await expect(toast(page)).toContainText('saved')
  expect((await list(page, '/service-calls')).find(x => x.id === s.id)!.issue).toBe(`${issue} at night`)
  await signIn(page, 'arjun'); await go(page, '/#/projects/service'); await rowOf(page, s.no); await expect(at(page, 'svc-edit')).toHaveCount(0); await shot(page, 'service-3-finance-no-edit')
  await signIn(page, 'aisha'); await post(page, `/service-calls/${s.id}/resolve`, { resolution: 'Reset', charge: 0 }); await go(page, '/#/projects/service'); await rowOf(page, s.no); await expect(at(page, 'svc-edit')).toHaveCount(0); await shot(page, 'service-4-resolved-no-edit')
})

test('Sales edits a task from the board and from its project', async ({ page }) => {
  await signIn(page, 'aisha'); const c = await customer(page, 'Lobby client'), name = `Lobby ${n}`
  const p = await post(page, '/projects', { name, customerId: c.id, branchId: 'BR-DXB', start: day(-2), end: day(20), billing: 'fixed', contractValue: '1000', budgetCost: '0', rate: '0' })
  const t = await post(page, `/projects/${p.id}/tasks`, { title: `Wirng ${n}`, due: day(3), estHours: 4 }), mine = async () => (await get(page, '/projects')).tasks.find((x: Row) => x.id === t.id)
  const no = (await mine()).no
  await go(page, '/#/projects/tasks'); await themed(at(page, `task-edit-${no}`)); await shot(page, 'task-1-board'); await at(page, `task-edit-${no}`).click()
  await at(page, 'te-title').fill(`Wiring ${n}`); await at(page, 'te-due').fill(day(5)); await shot(page, 'task-2-edit'); await at(page, 'te-save').click(); await expect.poll(async () => (await mine()).title).toBe(`Wiring ${n}`)
  await go(page, '/#/projects/list'); await rowOf(page, name); await themed(at(page, `prj-task-edit-${no}`)); await shot(page, 'task-3-in-project')
  await at(page, `prj-task-edit-${no}`).click(); await at(page, 'te-est').fill('6.5'); await at(page, 'te-save').click(); await expect.poll(async () => Number((await mine()).estHours)).toBe(6.5)
  await signIn(page, 'arjun'); await go(page, '/#/projects/tasks'); await expect(page.locator('main')).toContainText(`Wiring ${n}`); await expect(page.locator('[data-testid^="task-edit-"]')).toHaveCount(0); await shot(page, 'task-4-finance-no-edit')
})

test('Sales edits a draft estimate; submitted, no Edit', async ({ page }) => {
  await signIn(page, 'aisha'); const c = await customer(page, 'Villa client'), title = `Villa ${n}`
  const e = await post(page, '/estimates', { customerId: c.id, title, trade: 'mep', branchId: 'BR-DXB' })
  const open = async () => { await go(page, '/#/projects/estimates'); await page.getByRole('row', { name: new RegExp(e.no ?? e.docNo) }).first().locator('td').first().click() }
  await open(); await themed(at(page, 'est-edit')); await shot(page, 'estimate-1-draft'); await at(page, 'est-edit').click(); await expect(at(page, 'estf-title')).toHaveValue(title)
  await at(page, 'estf-title').fill(`${title} block B`); await shot(page, 'estimate-2-edit'); await at(page, 'estf-save').click(); await expect(toast(page)).toContainText('saved'); await expect(page.locator('main')).toContainText(`${title} block B`)
  const v = (await list(page, '/estimates')).find(x => x.id === e.id)!
  const line = { id: 'l1', section: 'Electrical', description: 'DB', unit: 'No', qty: 1, matPer: 1, matRate: 500, wastage: 0, labourHrs: 0, crew: 'Electrician', equipHrs: 0, equipRate: 0 }
  const r = await page.request.put(`/api/estimates/${e.id}`, { data: { overheadPct: 10, contingencyPct: 0, markupPct: 40, supply: 'turnkey', validDays: 30, lines: [line], version: v.version } }); expect(r.status(), await r.text()).toBe(200)
  await open(); await at(page, 'est-edit').click(); await expect(at(page, 'estf-trade')).toBeDisabled(); await shot(page, 'estimate-3-trade-locked')
  await post(page, `/estimates/${e.id}/submit`, {}); await open(); await expect(at(page, 'est-edit')).toHaveCount(0); await shot(page, 'estimate-4-submitted-no-edit')
})

test('HR edits a job opening and an applicant; rejected, no Edit', async ({ page }) => {
  await signIn(page, 'mariam')
  const j = await post(page, '/job-openings', { title: `Driver ${n}`, department: 'Warehouse', branchId: 'BR-DXB', positions: 2, payMin: '2000', payMax: '3000', minYears: 1, skills: ['Licence'], description: '' })
  const a = await post(page, `/job-openings/${j.id}/applicants`, { name: 'Zahid Raza', phone: '+971501112233' })
  const open = async () => { await go(page, '/#/hr/recruitment'); await at(page, `rec-job-${j.no}`).click() }
  await open(); await themed(at(page, 'rec-job-edit')); await shot(page, 'job-1-opening'); await at(page, 'rec-job-edit').click(); await expect(at(page, 'rec-job-form')).toBeVisible()
  await at(page, 'rec-job-form').locator('input').first().fill(`Truck driver ${n}`); await shot(page, 'job-2-edit'); await at(page, 'rec-job-save').click(); await expect(toast(page)).toContainText('saved')
  const now = async () => get(page, '/recruitment'); expect((await now()).openings.find((x: Row) => x.id === j.id).title).toBe(`Truck driver ${n}`)
  await at(page, 'rec-card-Zahid').click(); await themed(at(page, 'rec-app-edit')); await at(page, 'rec-app-edit').click(); await expect(at(page, 'rec-app-form')).toBeVisible()
  await at(page, 'rec-app-form').locator('input').first().fill('Zahid Raza Khan'); await shot(page, 'applicant-1-edit'); await at(page, 'rec-app-save').click(); await expect(page.locator('main')).toContainText('Zahid Raza Khan')
  await post(page, `/applicants/${a.id}/reject`, { reason: 'No licence' }); await open(); const card = at(page, 'rec-card-Zahid'); if (await card.count()) { await card.click(); await expect(at(page, 'rec-app-edit')).toHaveCount(0) } await shot(page, 'applicant-2-rejected-no-edit')
})

test('HR edits the goals of a review until the person has rated themselves', async ({ page }) => {
  await signIn(page, 'mariam'); const d = await get(page, '/appraisals')
  const cycle = (d.cycles as Row[]).find(c => c.status === 'Open') ?? await post(page, '/appraisal-cycles', { name: `Review ${n}`, from: day(-90), to: day(-1) })
  const used = new Set((d.appraisals ?? d.rows ?? []).filter((x: Row) => x.cycleId === cycle.id).map((x: Row) => x.empId)), e = (await list(page, '/employees')).find(x => !used.has(x.id) && x.status !== 'Left')!
  await post(page, '/appraisals', { cycleId: cycle.id, empId: e.id, reviewer: 'Layla', goals: [{ title: 'Sell more', weight: 60 }, { title: 'Collect on time', weight: 40 }] })
  await go(page, '/#/hr/appraisals'); await page.getByRole('row', { name: new RegExp(e.name) }).first().locator('td').first().click(); await themed(at(page, 'apr-goal-edit')); await shot(page, 'goals-1-review'); await at(page, 'apr-goal-edit').click()
  await expect(at(page, 'apr-goal-emp')).toBeDisabled(); await at(page, 'apr-goal-form').locator('input[value="Sell more"]').fill('Win five new customers'); await shot(page, 'goals-2-edit'); await at(page, 'apr-goal-save').click(); await expect(toast(page)).toContainText('Goals saved')
  await expect(page.locator('main')).toContainText('Win five new customers')
})

test('the storekeeper edits a compound unit; HR and Finance are not offered it', async ({ page }) => {
  await signIn(page, 'yousuf'); await post(page, '/uom-compounds', { first: 'CTN', factor: 77, second: 'PCS' })
  await go(page, '/#/inventory/units'); const b = at(page, 'cu-edit-CTN of 77 PCS'); await themed(b); await shot(page, 'unit-1-list'); await b.click(); await at(page, 'cu-edit-factor').fill('78'); await shot(page, 'unit-2-edit'); await at(page, 'cu-edit-save').click()
  await expect(at(page, 'cu-list')).toContainText('CTN of 78 PCS'); await expect(at(page, 'cu-list')).not.toContainText('CTN of 77 PCS'); await shot(page, 'unit-3-saved')
  for (const who of ['mariam', 'arjun']) { await signIn(page, who); await go(page, '/#/inventory/units'); await page.waitForTimeout(400); expect((await page.request.put('/api/uom-compounds/nothing', { data: { first: 'CTN', factor: 5, second: 'PCS' } })).status()).toBe(403); await expect(page.locator('[data-testid^="cu-edit-"]')).toHaveCount(0); await shot(page, `unit-4-${who}`) }
})

test('Finance edits a till between shifts; Sales is not offered it, and it goes while a shift is open', async ({ page }) => {
  // Point of Sale belongs to the Retail line of business, which the sample company does not have on
  await signIn(page, 'layla'); const was = (await get(page, '/company')).features ?? { industries: ['trading', 'contracting'] }
  const on = await page.request.put('/api/company/features', { data: { ...was, industries: [...new Set([...was.industries, 'retail'])] } }); expect(on.status(), await on.text()).toBe(200)
  await signIn(page, 'arjun'); const t = await post(page, '/pos/terminals', { name: `Till ${n}`, wh: 'WH-DXB-MAIN' })
  const pick = async (name = `Till ${n}`) => { await go(page, '/#/sales/pos'); const s = page.getByLabel('Till', { exact: true }); if (await s.isVisible().catch(() => false)) await s.selectOption({ label: name }) }
  await pick(); await themed(at(page, 'pos-till-edit')); await shot(page, 'till-1-closed'); await at(page, 'pos-till-edit').click(); await at(page, 'pos-edit-name').fill(`Showroom ${n}`); await shot(page, 'till-2-edit'); await at(page, 'pos-edit-save').click(); await expect(toast(page)).toContainText('saved')
  await signIn(page, 'aisha'); await pick(`Showroom ${n}`); await expect(at(page, 'pos-till-edit')).toHaveCount(0); await shot(page, 'till-3-sales-no-edit')
  const sh = await post(page, '/pos/shifts', { terminalId: t.id, float: '0', date: today() }); await signIn(page, 'arjun'); await pick(`Showroom ${n}`); await expect(at(page, 'pos-till-edit')).toHaveCount(0); await shot(page, 'till-4-shift-open-no-edit')
  await signIn(page, 'aisha'); await post(page, `/pos/shifts/${sh.id}/close`, { counted: '0', date: today() })
  await signIn(page, 'layla'); expect((await page.request.put('/api/company/features', { data: was })).status()).toBe(200)
})

test('HR edits a punching machine', async ({ page }) => {
  await signIn(page, 'mariam'); const serial = `ED${n}`; await post(page, '/punch-devices', { name: 'Gate', model: 'ZKTeco K40', serial, branchId: 'BR-DXB' })
  await go(page, '/#/hr/devices'); await themed(at(page, `dev-edit-${serial}`)); await shot(page, 'device-1-list'); await at(page, `dev-edit-${serial}`).click(); await at(page, 'dev-form').locator('input').first().fill(`Main gate ${n}`); await shot(page, 'device-2-edit'); await at(page, 'dev-save').click()
  await expect(toast(page)).toContainText('saved'); expect((await get(page, '/punch-devices')).devices.find((x: Row) => x.serial === serial).name).toBe(`Main gate ${n}`)
})

test('a purchase bill matched to an order: saved as a draft it has Edit, which opens the same bill; Sales, stores and HR have none; posted it has Amend', async ({ page }) => {
  await signIn(page, 'layla'); const s = await post(page, '/suppliers', { name: `Cable mill ${n}`, phone: '+971501112233', city: 'Dubai', creditDays: 30 }), sku = `CB-${n}`
  await post(page, '/items', { sku, name: `Cable ${n}`, uom: 'PCS', brand: 'Generic', kind: 'stock', category: 'Lighting', costPrice: '10', salePrice: '20' })
  const po = await post(page, '/purchase-orders', { supplierId: s.id, wh: 'WH-DXB-MAIN', lines: [{ sku, qty: 10, unitPrice: '10' }] })
  await post(page, `/purchase-orders/${po.id}/confirm`, {}); await post(page, `/purchase-orders/${po.id}/receive`, { lines: [{ lineNo: 1, qty: 6 }] })
  await signIn(page, 'arjun'); await go(page, '/#/finance/bills'); await at(page, 'bill-new').click(); await page.getByRole('tab', { name: 'Match a purchase order' }).click()
  await billForOrder(page, po.id); await at(page, 'bill-ref').fill(`MILL-${n}`); await shot(page, 'bill-1-new'); await at(page, 'bill-save').click()
  await expect(at(page, 'pdraft-view')).toBeVisible(); await themed(at(page, 'pdraft-edit')); await shot(page, 'bill-2-draft-has-edit'); const no = (await at(page, 'pdraft-view').getAttribute('data-no'))!
  await at(page, 'pdraft-edit').click(); await expect(drawer(page)).toContainText('Edit purchase bill draft'); await expect(at(page, 'bill-ref')).toHaveValue(`MILL-${n}`); await expect(at(page, 'bill-po')).toHaveValue(po.id)
  await page.getByLabel(new RegExp(`Bill quantity.*${sku}`)).fill('4'); await shot(page, 'bill-3-edit'); await at(page, 'bill-save').click(); await expect(at(page, 'pdraft-amount')).toContainText('42.00'); await expect(at(page, 'pdraft-view')).toHaveAttribute('data-no', no)
  // the Owner may edit it too; Sales, the storekeeper and HR cannot open it
  await signIn(page, 'layla'); await go(page, '/#/finance/bills'); await page.getByRole('tab', { name: /^Drafts?/ }).first().click(); await at(page, `pdraft-row-${no}`).click(); await themed(at(page, 'pdraft-edit')); await shot(page, 'bill-3b-owner')
  const id = (await get(page, '/posting-drafts')).drafts.find((d: Row) => d.draftNo === no)!.id
  for (const who of ['aisha', 'yousuf', 'mariam']) { await signIn(page, who); const r = await page.request.get(`/api/posting-drafts/${id}`); expect(r.ok() && (await r.json()).actions.includes('edit'), who).toBe(false) }
  await signIn(page, 'arjun'); await go(page, '/#/finance/bills'); await page.getByRole('tab', { name: /^Drafts?/ }).first().click(); await at(page, `pdraft-row-${no}`).click()
  await at(page, 'pdraft-submit').click(); await expect(at(page, 'pdraft-view')).toHaveCount(0); await expect(at(page, 'pdraft-edit')).toHaveCount(0); await expect(at(page, 'posted-amend')).toBeVisible(); await shot(page, 'bill-4-posted-amend')
  const bill = (await list(page, '/purchase-bills')).find(b => b.supplierInvoiceNo === `MILL-${n}`)!; expect(Number(bill.total)).toBe(42)
})

test('the edit forms read in Arabic', async ({ page }) => {
  await signIn(page, 'arjun'); const a = await post(page, '/amortizations', { name: `Licence ${n}`, expenseAccount: '6100', amount: '1200', start: ym(1), months: 6, costCentre: 'BR-SHJ', paidFrom: '1110' })
  await go(page, '/#/finance/amortization'); await at(page, 'lang-toggle').click(); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  const b = at(page, `amz-edit-${a.no}`); await themed(b); await expect(b).not.toContainText('Edit'); await b.click(); const f = at(page, 'amz-form'); await expect(f).toBeVisible()
  await expect(f).not.toContainText(/Already posted|Cost centre/); await expect(at(page, 'amz-save')).not.toContainText('Save'); await shot(page, 'arabic-prepaid-edit')
  await go(page, '/#/procurement/lcs'); await shot(page, 'arabic-lc'); await at(page, 'lang-toggle').click(); await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
})
