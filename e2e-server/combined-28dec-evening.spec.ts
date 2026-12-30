import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { drawer, get, go, KEEPER, KPW, makeKeeper, post, shot, signIn, today, uniq, type Row } from './acceptance-helpers'

/* Combined check of 28 Dec, afternoon and evening: notes, Copy, keyboard lines, one place for Edit and Delete, sales
   commission, an order against its quotation, the wide logo, Home's quick buttons and small phones, where they meet. */
test.use({ actionTimeout: 10_000 })
test.describe.configure({ timeout: 420_000 })
test.beforeEach(() => forgetBranches())
const n = uniq(), WH = 'WH-DXB-MAIN', DESK = { width: 1440, height: 900 }, PHONE = { width: 390, height: 844 }, SMALL = { width: 360, height: 740 }
const A = `EVA-${n}`, B = `EVB-${n}`, C = `EVC-${n}`
const at = (page: Page, id: string) => page.getByTestId(id)
let cust: Row, quote: Row
const open = async (page: Page, spec: object) => { await page.goto('about:blank'); await page.goto(`/?panel=${encodeURIComponent(JSON.stringify(spec))}`); await expect(drawer(page)).toBeVisible({ timeout: 20_000 }) }
const key = (page: Page, k: string) => page.keyboard.press(k)
const on = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid ?? '')
/** Nothing in the top layer leaves the screen, is cut, or lies over its neighbour. */
const wrong = (page: Page) => page.evaluate(() => {
  const bad: string[] = [], say = (x: Element) => x.getAttribute('data-testid') ?? (x.textContent ?? '').trim().slice(0, 40)
  if (document.documentElement.scrollWidth > innerWidth + 1) bad.push('the page slides sideways')
  const el = [...document.querySelectorAll('.modal, .drawer')].filter(x => x.getClientRects().length).at(-1) ?? document.querySelector('main')!
  if (el.scrollWidth > el.clientWidth + 1) bad.push(`${say(el)} slides sideways by ${el.scrollWidth - el.clientWidth}`)
  const sticky = (x: Element) => { for (let y: Element | null = x; y && y !== el; y = y.parentElement) if (/sticky|fixed|absolute/.test(getComputedStyle(y).position)) return y; return null }
  const parts = [...el.querySelectorAll<HTMLElement>('button, input, select, textarea, h2, h3, .badge')].filter(x => { const r = x.getBoundingClientRect(); return r.width > 2 && r.height > 2 && getComputedStyle(x).visibility !== 'hidden' && !x.closest('details:not([open]) > :not(summary), .sr-only') })
  for (const x of parts) { const r = x.getBoundingClientRect(), slid = x.closest('.dt-scroll, .table-wrap, .seg, .hd-tabs')
    if (!slid && (r.left < -1 || r.right > innerWidth + 1)) bad.push(`${say(x)} is off the screen`)
    if (x.matches('button.btn, .badge') && x.scrollWidth > x.clientWidth + 1) bad.push(`${say(x)} is cut`) }
  parts.forEach((x, i) => { for (const y of parts.slice(i + 1)) { if (x.contains(y) || y.contains(x) || sticky(x) !== sticky(y)) continue
    const p = x.getBoundingClientRect(), q = y.getBoundingClientRect(); if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 3 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 3) bad.push(`${say(x)} lies over ${say(y)}`) } })
  return bad
})
const arabic = async (page: Page, yes: boolean) => { await page.setViewportSize(DESK); await page.goto('/#/reports/home'); await expect(at(page, 'user-menu')).toBeVisible(); if (((await page.locator('html').getAttribute('dir')) === 'rtl') !== yes) await at(page, 'lang-toggle').click(); await expect(page.locator('html')).toHaveAttribute('dir', yes ? 'rtl' : 'ltr') }

test.beforeAll(async ({ browser }) => {
  await makeKeeper(browser)
  const page = await browser.newPage(); await signIn(page, 'layla')
  for (const [sku, name] of [[A, 'Evening lamp'], [B, 'Evening cable'], [C, 'Evening switch']]) await post(page, '/items', { sku, name: `${name} ${n}`, brand: 'Generic', uom: 'PCS', salePrice: '100', stdCost: '40' })
  await post(page, '/goods-receipts', { supplierId: 's4', wh: WH, deliveryNote: `EV-${n}`, lines: [A, B, C].map(sku => ({ sku, qty: 100, unitCost: '40' })) })
  cust = await post(page, '/customers', { name: `Evening Fitout ${n}`, phone: '+971501112299', city: 'Dubai', creditDays: 30, creditLimit: '90000' })
  quote = await post(page, '/quotations', { customerId: cust.id, branchId: 'BR-DXB', wh: WH, date: today(), docDiscount: '10', lines: [{ sku: A, qty: 4, unitPrice: '100' }, { sku: B, qty: 2, unitPrice: '50' }] })
  await page.close()
})

test('Sales: an order from a quotation written by keyboard, its differences, a note, and a copy that takes neither', async ({ page }) => {
  await signIn(page, 'aisha'); await page.evaluate(() => localStorage.setItem('profix.e2e.openAfterSave', '1'))
  await get(page, `/quotations/${quote.id}`)
  await page.goto('/#/sales/orders'); await page.getByRole('button', { name: /New sales order/ }).first().click(); await expect(at(page, 'so-copy-quote-pick')).toHaveCount(0); await at(page, 'so-customer').selectOption(cust.id); await at(page, 'so-copy-quote-pick').selectOption(quote.id)
  const d = drawer(page); await expect(d.getByTestId(`qty-${A}`)).toHaveValue('4'); await expect(at(page, 'so-variance')).toHaveCount(0)
  await d.getByTestId(`qty-${A}`).focus(); await page.keyboard.type('6'); await key(page, 'ArrowDown'); expect(await on(page)).toBe(`qty-${B}`)
  await key(page, 'Enter'); await expect(at(page, 'line-new')).toBeVisible(); await page.keyboard.type(C, { delay: 60 }); await key(page, 'Enter'); await expect.poll(() => on(page)).toBe(`desc-${C}`)
  await expect(at(page, `so-variance-${A}-qty`)).toContainText('4 to 6'); await expect(at(page, `so-variance-${C}-added`)).toBeVisible()
  await at(page, 'so-variance').scrollIntoViewIfNeeded(); await shot(page, 'desktop-01-order-differs')
  // the discount on the whole document moves no price
  await expect(at(page, 'so-variance').locator('li')).toHaveCount(2)
  await page.locator('.drawer-foot .btn-primary').last().click(); await expect(at(page, 'doc-notes')).toBeVisible({ timeout: 20_000 })
  await expect(at(page, 'so-variance')).toBeVisible(); await expect(at(page, 'so-variance').locator('li')).toHaveCount(2)
  await shot(page, 'desktop-02-order-saved')
  await at(page, 'doc-notes-toggle').click(); const box = at(page, 'doc-note-text'); await box.focus(); await page.keyboard.type('Deliver before noon'); await key(page, 'Backspace'); await expect(box).toHaveText('Deliver before noo')
  await page.keyboard.type('n'); await key(page, 'Enter'); await page.keyboard.type('Gate 4'); await key(page, 'ArrowUp'); expect(await on(page)).toBe('doc-note-text')
  await expect(box).toHaveText('Deliver before noon Gate 4', { useInnerText: true }); await at(page, 'doc-note-add').click(); await expect(at(page, 'doc-notes-title')).toHaveText('Notes (1)')
  await shot(page, 'desktop-03-order-note')
  const no = /(SO|DRF)-[\w-]+/.exec(await page.locator('.drawer-head').last().innerText())![0]
  await page.locator('.drawer-head').last().getByTestId('doc-copy').click(); await expect(at(page, 'copied-from')).toContainText(no)
  await expect(at(page, 'so-variance')).toHaveCount(0)
  await d.getByTestId(`qty-${B}`).focus(); await key(page, 'Control+d'); await expect(d.locator('tr[data-sku]')).toHaveCount(2); await key(page, 'Control+z'); await expect(d.locator('tr[data-sku]')).toHaveCount(3)
  await shot(page, 'desktop-04-copy-of-order')
  await page.locator('.drawer-foot .btn-primary').last().click(); await expect(at(page, 'copied-from')).toHaveCount(0); await expect(at(page, 'doc-notes-title')).toHaveText('Notes')
  await expect(at(page, 'so-variance')).toHaveCount(0); await shot(page, 'desktop-05-copy-saved')
})

test('Commission: policy, sheets and settlement on a computer, in English and Arabic, and on phones of 390 and 360', async ({ page }) => {
  const seen: string[] = [], look = async (name: string) => { await page.waitForTimeout(300); for (const w of await wrong(page)) seen.push(`${name}: ${w}`); await shot(page, name) }
  await signIn(page, 'layla')
  const aisha = ((await get(page, '/users')) as unknown as Row[]).find(u => u.email === 'aisha@marwacoast.example')!.id
  const inv = await post(page, '/sales-invoices', { salesmanId: aisha, customerId: cust.id, date: today(), wh: WH, deliver: true, lines: [{ sku: A, qty: 10, unitPrice: '100' }] })
  await post(page, '/customer-receipts', { customerId: cust.id, date: today(), bankAccount: '1110', amount: '1050', allocations: [{ invoiceId: inv.id, amount: '1050' }] })
  const goto = async (s: string) => { await page.goto(`/#/sales/commission-${s}`); await expect(page.locator('main h1, main h2').first()).toBeVisible({ timeout: 20_000 }); await page.waitForTimeout(700) }
  await signIn(page, 'arjun')
  await goto('policies'); await at(page, 'cp-new').click(); await at(page, 'cp-t-slab').click(); await at(page, 'cp-name').fill('Evening slabs')
  for (const [i, r] of ['1', '2', '3', '4'].entries()) await at(page, `cp-m0-rate-${i}`).fill(r)
  await at(page, 'cp-m0-rate-3').focus(); await key(page, 'Enter'); await expect.poll(() => on(page)).toBe('cp-m0-from-4'); await key(page, 'Control+d'); await expect(at(page, 'cp-m0-slab-4')).toHaveCount(0)
  await at(page, 'cp-m0-slabs').scrollIntoViewIfNeeded(); await look('desktop-10-policy-form')
  await at(page, 'cp-m0-to-3').fill('')
  await at(page, 'cp-save').click(); await expect(at(page, 'cp-view')).toBeVisible()
  for (const ar of [false, true]) for (const size of [DESK, { width: 900, height: 1100 }, PHONE, SMALL]) {
    await arabic(page, ar); await page.setViewportSize(size); await goto('policies'); const t = `${size.width}${ar ? '-ar' : ''}`
    await page.locator('[data-testid="cp-table"] tbody tr').first().click(); await expect(at(page, 'cp-view').locator('.modal-head').getByTestId('cp-edit')).toHaveText(/Edit|تعديل/); await expect(at(page, 'cp-view').locator('.modal-head').getByTestId('cp-delete')).toBeVisible(); await look(`p-11-policy-draft-${t}`)
    await at(page, 'cp-delete').click(); await look(`p-12-policy-delete-${t}`); await key(page, 'Escape'); await at(page, 'cp-edit').click(); await expect(at(page, 'cp-form')).toBeVisible(); await look(`p-13-policy-edit-${t}`)
  }
  await arabic(page, false); await goto('policies'); await page.locator('[data-testid="cp-table"] tbody tr').first().click(); await at(page, 'cp-activate').click(); await at(page, 'cp-activate-ok').click(); await expect(at(page, 'cp-activate')).toHaveCount(0)
  await goto('processing'); await at(page, 'cx-calc').click(); await at(page, 'cc-ok').click(); await expect(at(page, 'cc-pop')).toHaveCount(0); await at(page, 'cx-sheets').click(); await at(page, 'cg-ok').click(); await expect(at(page, 'cv-page')).toBeVisible()
  for (const ar of [false, true]) for (const size of [DESK, PHONE, SMALL]) {
    await arabic(page, ar); await page.setViewportSize(size); const t = `${size.width}${ar ? '-ar' : ''}`
    for (const s of ['dashboard', 'policies', 'targets', 'processing', 'approvals', 'settlements', 'reports']) { await goto(s); await look(`p-20-${s}-${t}`) }
    await goto('processing'); await page.locator('[data-testid="cx-table"] tbody tr').first().click(); await expect(at(page, 'cm-earning')).toBeVisible(); await look(`p-21-sale-${t}`); await at(page, 'cx-share').click(); await look(`p-22-share-${t}`)
    await goto('approvals'); await page.reload(); await page.locator('[data-testid="cv-table"] tbody tr td:nth-child(2)').first().click(); await expect(at(page, 'cv-pop')).toBeVisible(); await look(`p-23-sheet-${t}`)
  }
  await arabic(page, false); await goto('approvals'); await page.locator('[data-testid="cv-table"] tbody tr td:nth-child(2)').first().click(); await at(page, 'cv-submit').click(); await expect(at(page, 'cv-submit')).toHaveCount(0)
  await signIn(page, 'layla'); await goto('approvals'); await page.locator('[data-testid="cv-table"] tbody tr td:nth-child(2)').first().click(); await at(page, 'cv-approve').click(); await expect(at(page, 'cv-approve')).toHaveCount(0)
  await signIn(page, 'arjun'); await goto('settlements'); await at(page, 'cl-new').click(); await at(page, 'cl-method').selectOption('payment'); await at(page, 'cl-bank').selectOption('1110'); await look('desktop-30-pay'); await at(page, 'cl-save').click(); await expect(at(page, 'cl-pop')).toBeVisible()
  for (const ar of [false, true]) for (const size of [DESK, PHONE, SMALL]) { await arabic(page, ar); await page.setViewportSize(size); const t = `${size.width}${ar ? '-ar' : ''}`; await goto('settlements'); await page.locator('[data-testid="cl-table"] tbody tr').first().click(); await expect(at(page, 'cl-pop')).toBeVisible(); await look(`p-31-settlement-${t}`); await at(page, 'cl-edit').click(); await look(`p-32-settlement-edit-${t}`) }
  await arabic(page, false)
  expect(seen).toEqual([])
})

test('Notes on a policy, a sheet and a settlement: who may open one reads them, and the bell opens the document', async ({ page }) => {
  const note = async (pop: string, text: string) => { const p = at(page, pop); await p.getByTestId('doc-notes-toggle').click(); await p.getByTestId('doc-note-text').fill(text); await p.getByTestId('doc-note-add').click(); await expect(p.getByTestId('doc-notes-title')).toHaveText('Notes (1)') }
  await signIn(page, 'arjun')
  await page.goto('/#/sales/commission-policies'); await page.locator('[data-testid="cp-table"] tbody tr').first().click(); await note('cp-view', 'Agreed for this year')
  await page.goto('/#/sales/commission-approvals'); await at(page, 'cv-tab-all').click(); await page.locator('[data-testid="cv-table"] tbody tr td:nth-child(2)').first().click(); await expect(at(page, 'cv-discard')).toHaveCount(0)
  const me = { name: (await get(page, '/commission-approvals')).rows[0].salesman as string }
  await note('cv-pop', `@${me.name} this is your December sheet`); await shot(page, 'desktop-33-sheet-note')
  await page.setViewportSize(PHONE); await shot(page, 'phone-33-sheet-note'); expect(await wrong(page)).toEqual([]); await page.setViewportSize(DESK)
  await page.goto('/#/sales/commission-settlements'); await page.locator('[data-testid="cl-table"] tbody tr').first().click(); await note('cl-pop', 'Pay before the holiday')
  const draft = (await get(page, '/commission-settlements')).rows[0].id
  // the salesman: the bell opens their own sheet with its notes; a settlement still a draft is not theirs to see
  await signIn(page, 'aisha'); expect((await page.request.get(`/api/doc-notes/commission_settlement/${draft}`)).status()).toBe(404)
  for (const from of ['/#/reports/home', '/#/sales/commission-approvals']) { await page.goto('about:blank'); await page.goto(from); await at(page, 'notif-btn').click(); await page.getByText(/named you in a note on commission sheet/).first().click(); await expect(at(page, 'cv-pop').getByTestId('doc-note')).toContainText('December sheet') }
})

test('A wide logo beside the menus, on Home and the commission screens, for each role', async ({ page }) => {
  const LOGO = `data:image/png;base64,${readFileSync(new URL('../e2e/fixtures/logo-wide.png', import.meta.url)).toString('base64')}`, seen: string[] = []
  await signIn(page, 'layla'); const c = await get(page, '/company'); const r = await page.request.put('/api/company', { data: { version: c.version, name: c.name, legalName: c.legalName, trn: c.trn, address: c.address, phone: c.phone, email: c.email, logoUrl: LOGO } }); expect(r.status(), await r.text()).toBe(200)
  for (const [who, pw] of [['layla'], ['arjun'], ['aisha'], ['mariam'], [KEEPER, KPW], ['yousuf']] as [string, string?][]) {
    await page.setViewportSize(DESK); await signIn(page, who, pw)
    for (const size of [DESK, { width: 1100, height: 800 }, PHONE, SMALL]) { await page.setViewportSize(size); await page.goto('/#/reports/home'); await page.reload(); await expect(at(page, 'home-customize')).toBeVisible({ timeout: 20_000 }); await page.waitForTimeout(500); for (const w of await wrong(page)) seen.push(`${who} ${size.width}: ${w}`); await shot(page, `logo-${who.split('@')[0]}-${size.width}`)
      const nav = await page.evaluate(() => { const r = [...document.querySelectorAll('nav.topnav button, header button')].filter(b => !b.closest('.tn-menu')).map(b => [b, b.getBoundingClientRect()] as const).filter(([, b]) => b.width > 0); const o: string[] = []; r.forEach(([x, a], i) => r.slice(i + 1).forEach(([y, b]) => { if (!x.contains(y) && !y.contains(x) && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) o.push(`${x.textContent}|${y.textContent}`) })); return o }); if (nav.length) seen.push(`${who} ${size.width} bar: ${nav.slice(0, 4).join(', ')}`) }
  }
  expect(seen).toEqual([])
})
