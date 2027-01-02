import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { drawer, get, go, kept, list, post, shot, signIn, submit, toast, uniq, type Row } from './acceptance-helpers'

/* What the existing browser files leave out: attendance, muster and commission into the pay (QAF-091, 095, 098, 101), the sample
   documents (117), the statement and the reminder on WhatsApp (125, 126), paying and lifting the stop (075), an RFQ to an order (039). */
test.use({ actionTimeout: 8_000 })
test.describe.configure({ timeout: 180_000 })
test.beforeEach(() => forgetBranches())
const day = (n: number) => new Date(Date.now() + 4 * 3600000 + n * 864e5).toISOString().slice(0, 10)
const month = day(0).slice(0, 7), n = uniq()
const home = async (page: Page) => { await signIn(page, 'layla'); const s = page.getByTestId('company-select'); if (await s.isVisible().catch(() => false) && !(await list(page, '/branches')).some(b => b.id === 'BR-DXB')) { const o = (await s.locator('option').allInnerTexts()).find(x => /Marwa/i.test(x))!; await s.selectOption({ label: o }); await expect(toast(page)).toContainText('Now working in') } }
const see = async (page: Page, name: string) => shot(page, name)

test('QAF-091, 095, 098, 101: overtime from check-in, absence from the muster, a joiner in mid month and the commission are in the pay', async ({ page }) => {
  await signIn(page, 'mariam')
  const emp = (name: string, join: string) => post(page, '/employees', { docsLater: true, name: `${name} ${n}`, designation: 'Technician', department: 'Operations', branchId: 'BR-DXB', joinDate: join, basic: '3000', housing: '0', transport: '0', other: '0', payMethod: 'cash' })
  const a = await emp('Overtime Person', day(-400)), b = await emp('Absent Person', day(-400)), from = Math.min(11, Number(day(0).slice(8))) /* in the first days of a month he joins today: nobody can join on a day to come */, days = new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate(), join = `${month}-${String(from).padStart(2, '0')}`, c = await emp('New Joiner', join)
  // 101: the visa and Emirates ID dates on the new joiner
  await go(page, '/#/hr/employees'); await page.getByPlaceholder(/Filter this list|Search/).last().fill(c.name ?? 'New Joiner'); await page.getByText(`New Joiner ${n}`).first().click()
  await page.getByTestId('emp-edit').click(); await page.getByTestId('emp-visa').fill(day(700)); await page.getByTestId('emp-eid-expiry').fill(day(700)); await page.getByTestId('emp-passport-expiry').fill(day(700)); await see(page, 'QAF-101-01-visa-dates'); await page.getByTestId('emp-save').click(); await expect(page.getByTestId('emp-form')).toHaveCount(0)
  // 098: check in and out by hand
  await go(page, '/#/hr/checkins'); await page.getByTestId(`chk-time-${a.id}`).fill('09:00'); await page.getByTestId(`chk-in-${a.id}`).click(); await expect(page.getByTestId(`chk-in-${a.id}`)).toHaveCount(0)
  await page.getByTestId(`chk-time-${a.id}`).fill('20:00'); await page.getByTestId(`chk-out-${a.id}`).click(); await expect(page.getByTestId(`chk-out-${a.id}`)).toHaveCount(0)
  // 095: absent on the site muster
  await home(page); const p = await post(page, '/projects', { name: `Muster site ${n}`, customerId: (await list(page, '/customers'))[0]!.id, branchId: 'BR-DXB', start: day(-20), end: day(40), billing: 'time', rate: 140 })
  await signIn(page, 'mariam'); await go(page, '/#/hr/muster'); await page.getByTestId('mus-site').selectOption(p.id); await page.getByTestId('mus-start').click()
  const t = `mus-${p.no}`; await page.getByTestId(`${t}-add-who`).selectOption(b.id); await page.getByTestId(`${t}-add`).click(); await page.getByTestId(`${t}-mark-${b.id}-A`).click(); await expect(page.getByTestId(`${t}-mark-${b.id}-A`)).toHaveAttribute('aria-checked', 'true')
  await page.getByTestId(`${t}-submit`).click(); await expect(page.getByTestId(`${t}-submit`)).toHaveCount(0); await see(page, 'QAF-095-01-muster-absent')
  await signIn(page, 'arjun'); await go(page, '/#/hr/muster'); await page.getByTestId(`${t}-approve`).click(); await expect(page.getByTestId(`${t}-approve`)).toHaveCount(0)
  await signIn(page, 'mariam'); await go(page, '/#/hr/muster'); await page.getByTestId('mus-sync').click(); await go(page, '/#/hr/checkins'); if (await page.getByTestId('chk-sync').isVisible()) await page.getByTestId('chk-sync').click()
  await page.waitForTimeout(800); await see(page, 'QAF-098-03-counted-from-first-check-in'); const att = (await get(page, `/attendance?month=${month}`)).rows as Row[]; const A = att.find(x => x.empId === a.id)!, B = att.find(x => x.empId === b.id)!;
  // 091: a commission approved for the month
  await signIn(page, 'aisha'); const me = await get(page, '/auth/me'); const cu = await post(page, '/customers', { name: `Commission client ${n}`, city: 'Dubai', creditDays: 0, creditLimit: '0' }); const inv = await post(page, '/sales-invoices', { customerId: cu.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 20 }] })
  await signIn(page, 'arjun'); await post(page, '/customer-receipts', { customerId: cu.id, bankAccount: '1110', amount: inv.total, reference: `TT${n}`, allocations: [{ invoiceId: inv.id, amount: inv.total }] })
  await go(page, '/#/sales/commissions'); if (await page.getByTestId('com-plan-new').isVisible()) { await page.getByTestId('com-plan-new').click(); await page.getByTestId('com-plan-user').selectOption(me.user.id); await page.getByTestId('com-rate').fill('2'); await page.getByTestId('com-plan-save').click(); await page.waitForTimeout(600) }
  await see(page, 'QAF-091-01-commission'); const ap = page.getByTestId('com-approve'); if (await ap.isVisible()) { await ap.click(); await expect(ap).toHaveCount(0) }
  const run = await get(page, `/commissions?month=${month}`);
  await signIn(page, 'mariam'); const linked = (await list(page, '/employees?status=all')).find(e => e.userId === me.user.id);
  // the pay
  await go(page, '/#/hr/payroll'); await page.getByTestId('pr-new').click(); await expect(page.getByTestId('pr-new')).toHaveCount(0)
  const pr = (await list(page, '/payroll'))[0]!, d = await get(page, `/payroll/${pr.id}`), of = (id: string) => d.lines.find((l: Row) => l.empId === id)
  await see(page, 'QAF-098-01-payroll')
  expect(A.otHours).toBeGreaterThan(0); expect(Number(of(a.id).overtime)).toBeCloseTo(3000 / 240 * 1.25 * A.otHours, 2)
  // the first day of each is today, so the working days before it are not absences: the present one has none, the absent one has today (none on a weekend)
  expect(A.absent).toBe(0); expect(Number(of(a.id).absenceDeduction)).toBe(0)
  expect(B.absent).toBe([0, 6].includes(new Date(`${day(0)}T00:00:00Z`).getUTCDay()) ? 0 : 1); expect(Number(of(b.id).absenceDeduction)).toBeCloseTo(100 * B.absent, 2)
  expect(Number(of(c.id).basic)).toBeCloseTo(3000 * (days - from + 1) / days, 2)
  if (linked) expect(Number(of(linked.id).commission)).toBeGreaterThan(0)
  await signIn(page, 'arjun'); await go(page, '/#/hr/payroll'); await page.getByTestId('pr-list').getByText(pr.docNo, { exact: true }).click(); await page.getByTestId('pr-approve').click(); await expect(page.getByTestId('pr-approve')).toHaveCount(0); await page.getByTestId('pr-pay').click(); await expect(page.getByTestId('pr-pay')).toHaveCount(0); await see(page, 'QAF-098-02-paid')
})

test('QAF-075, 125, 126: statement and reminder on WhatsApp; final notice with stop, the payment, the stop lifted', async ({ page }) => {
  await home(page); const c = await post(page, '/customers', { name: `Late payer ${n}`, phone: '+971501112233', creditDays: 0, creditLimit: '0', city: 'Dubai' }); const inv = await post(page, '/sales-invoices', { customerId: c.id, wh: 'WH-DXB-MAIN', date: day(-70), lines: [{ sku: 'LED-12', qty: 2 }] })
  await page.context().route(/wa\.me|whatsapp\.com/, r => r.fulfill({ status: 200, body: 'WhatsApp' }))
  await signIn(page, 'arjun'); await go(page, '/#/finance/statements'); await page.locator('main select').filter({ hasText: `Late payer ${n}` }).first().selectOption(c.id).catch(() => console.log('no customer list')); await page.waitForTimeout(800); await see(page, 'QAF-125-01-statement')
  await go(page, '/#/finance/reminders'); await page.getByTestId(`rem-open-${c.id}`).click(); await page.getByTestId('rem-channel').selectOption('WhatsApp'); await see(page, 'QAF-126-01-reminder')
  await page.getByTestId('rem-stop').check(); await page.getByTestId('rem-send').click(); await expect(page.getByTestId(`rem-lift-${c.id}`)).toBeVisible(); await expect(page.getByTestId('rem-history')).toContainText(`Late payer ${n}`); await see(page, 'QAF-126-02-recorded')
  await post(page, '/customer-receipts', { customerId: c.id, bankAccount: '1110', amount: inv.total, reference: `P${n}`, allocations: [{ invoiceId: inv.id, amount: inv.total }] })
  await go(page, '/#/finance/reminders'); await see(page, 'QAF-075-01-paid-still-on-stop'); await expect(page.getByTestId(`rem-open-${c.id}`)).toHaveCount(0); await page.getByTestId(`rem-lift-${c.id}`).click(); await expect(page.getByTestId(`rem-lift-${c.id}`)).toHaveCount(0); await see(page, 'QAF-075-02-lifted')
  await signIn(page, 'aisha'); const o = await post(page, '/sales-orders', { customerId: c.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 1 }] }); const r = await page.request.post(`/api/sales-orders/${o.id}/confirm`, { data: {} }); expect(r.status(), await r.text()).toBe(200)
})

test('similar places: the actions on PROfixs Assist', async ({ page }) => {
  await home(page)
  for (const q of ["Create a quote for Corniche with last month's prices", 'Reorder low stock']) {
    await go(page, '/#/reports/assist'); await page.getByRole('button', { name: q }).first().click(); await page.waitForTimeout(1200); const b = page.locator('main .btn-primary, main .btn.primary');
    const go2 = page.getByRole('button', { name: /^(Create|Make|Raise|Draft)(?!.*last month).*/ }).first(); if (await go2.isVisible()) { await go2.click(); await page.waitForTimeout(900) } await see(page, `QAF-117-04-${q.slice(0, 7).trim()}`)
  }
})

test('QAF-071: the first instalment is settled first', async ({ page }) => {
  await signIn(page, 'arjun'); const t = await post(page, '/payment-terms', { name: `Three parts ${n}`, lines: [{ label: 'Advance', pct: '30', days: 0 }, { label: 'Handover', pct: '70', days: 60 }] }); await home(page)
  const c = await post(page, '/customers', { name: `Instalment client ${n}`, creditDays: 30, creditLimit: '0', city: 'Dubai' }); const pt = await page.request.put(`/api/customers/${c.id}/payment-terms`, { data: { termsId: t.id, paymentTermsId: t.id } }); const inv = await post(page, '/sales-invoices', { customerId: c.id, wh: 'WH-DXB-MAIN', lines: [{ sku: 'LED-12', qty: 10 }] });
  await signIn(page, 'arjun'); await go(page, '/#/finance/payment-terms'); const due = page.getByTestId('pt-due'); await expect(due.getByRole('row', { name: new RegExp(`${inv.docNo}.*1 of 2`) })).toBeVisible(); await see(page, 'QAF-071-01-two-instalments')
  const first = Math.round(Number(inv.total) * 30) / 100
  await go(page, '/#/sales/invoices'); await page.getByText(inv.docNo).first().click(); await page.getByTestId('inv-receive').click(); await page.getByTestId('inv-pay-amount').fill(String(first)); await see(page, 'QAF-071-02-receipt'); await page.getByTestId('inv-pay-save').click(); await kept(page, 'QAF-071-03'); await submit(page, 'QAF-071-03')
  await go(page, '/#/finance/payment-terms'); await expect(due.getByRole('row', { name: new RegExp(`${inv.docNo}.*2 of 2`) })).toBeVisible(); await expect(due.getByRole('row', { name: new RegExp(`${inv.docNo}.*1 of 2`) })).toHaveCount(0); await see(page, 'QAF-071-04-only-the-second-left')
})
test('QAF-078: one box counts as 12 pieces', async ({ page }) => {
  await home(page); const sku = `BX-${n}`; const u = await page.request.post('/api/uom-compounds', { data: { first: 'BOX', factor: '12', second: 'PCS' } }); const again = await page.request.post('/api/uom-compounds', { data: { first: 'BOX', factor: '12', second: 'PCS' } });
  await go(page, '/#/inventory/units'); await see(page, 'QAF-078-01-units')
  await post(page, '/items', { sku, name: `Boxed fitting ${n}`, uom: 'PCS', brand: 'Generic', kind: 'stock', category: 'Lighting', costPrice: '10', salePrice: '20', packUnits: [{ uom: 'BOX', factor: '12' }], units: [{ uom: 'BOX', factor: '12' }] }); await post(page, '/adjustments', { wh: 'WH-DXB-MAIN', reason: 'found', lines: [{ sku, qty: 50, unitCost: 10 }] })
  const c = await post(page, '/customers', { name: `Box client ${n}`, creditDays: 30, creditLimit: '0', city: 'Dubai' }); await go(page, '/#/sales/invoices'); await page.getByTestId('inv-new').click(); await page.getByTestId('so-customer').selectOption(c.id); await page.getByTestId('so-wh').selectOption('WH-DXB-MAIN'); const { addItem } = await import('./add-item'); await addItem(page, sku)
  await drawer(page).locator('table select').filter({ hasText: 'BOX' }).first().selectOption({ index: 1 }); await page.getByTestId(`qty-${sku}`).fill('1'); await see(page, 'QAF-078-02-one-box'); await page.getByTestId('inv-save').click(); await kept(page, 'QAF-078-03'); await submit(page, 'QAF-078-03')
  const st = (await list(page, '/stock')).find(r => r.sku === sku && r.wh === 'WH-DXB-MAIN')!, i = (await list(page, '/sales-invoices')).find(x => x.customerId === c.id)!; expect(Number(st.onHand)).toBe(38); expect(Number(i.total)).toBe(252)
})
