/* 26 Dec: a journal entered in US dollars showed only AED once it was saved. The dollars and the rate now stay beside the AED on the
   draft, the posted journal, the Journal Entries list, the printed voucher and a repeating journal; the debit note prints its
   currency too. For the accountant and the owner, at Dubai and Sharjah, on a computer, a phone and in Arabic. */
import { test, expect, type Locator, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

const PW = 'Profix-e2e-2026', SHOTS = process.env.SHOTS_DIR, T = String(Date.now()).slice(-6)
type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const ready = (page: Page) => expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click(); await ready(page)
}
const drawer = (page: Page) => page.locator('.drawer').last()
const shot = async (page: Page, name: string, at?: Locator) => { if (!SHOTS) return; if (at) await at.scrollIntoViewIfNeeded(); await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}/${name}.png`, style: '.toast { visibility: hidden }' }) }
const get = async (page: Page, path: string) => { const r = await page.request.get('/api' + path); expect(r.ok(), `${path} ${await r.text()}`).toBeTruthy(); return r.json() as Promise<Row> }
const send = async (page: Page, method: 'post' | 'put', path: string, data: object = {}) => { const r = await page.request[method]('/api' + path, { data }); expect(r.status(), `${path} ${await r.text()}`).toBe(200); return r.json() as Promise<Row> }
const day = (n = 0) => new Date(Date.now() + 4 * 3600000 + n * 86400000).toISOString().slice(0, 10)
const open = async (page: Page, spec: Row) => { await page.goto('about:blank'); await page.goto(`/?panel=${encodeURIComponent(JSON.stringify(spec))}#/home`); await ready(page); await expect(drawer(page)).toBeVisible({ timeout: 20_000 }) }
/** what is cut, off the screen or sliding sideways in the open panel */
const wrong = (page: Page) => drawer(page).evaluate(el => {
  const bad: string[] = []
  for (const t of el.querySelectorAll<HTMLElement>('table.dt')) {
    if (t.getBoundingClientRect().width < 2) continue
    if (t.scrollWidth > t.clientWidth + 1) bad.push(`slides sideways: ${t.dataset.testid}`)
    for (const td of t.querySelectorAll<HTMLElement>('tbody td')) {
      const r = td.getBoundingClientRect(); if (r.width < 2) continue
      if (r.left < 0 || r.right > innerWidth + 1) bad.push(`off the screen: ${td.textContent}`)
      if (td.scrollWidth > td.clientWidth + 1) bad.push(`cut: ${td.textContent}`)
    }
  }
  if (el.scrollWidth > el.clientWidth + 1) bad.push('the panel slides sideways')
  if (document.documentElement.scrollWidth > innerWidth + 1) bad.push('the page slides sideways')
  return bad
})
const paper = async (page: Page, button: string, name: string, texts: (string | RegExp)[]) => {
  await page.getByTestId(button).last().click(); const v = page.getByTestId('doc-view'); await expect(v).toBeVisible()
  for (const t of texts) await expect(v).toContainText(t)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  await shot(page, name); await page.getByTestId('doc-close').click()
}
const fillJournal = async (page: Page, memo: string, branch: string, lines: [string, string, string][], cur?: [string, string]) => {
  await page.goto('/#/finance/journal'); await page.getByTestId('journal-new').click()
  await page.getByTestId('jv-memo').fill(memo); await page.getByTestId('jv-branch').selectOption(branch)
  if (cur) { await page.getByTestId('jv-currency').selectOption(cur[0]); await page.getByTestId('jv-rate').fill(cur[1]) }
  for (let i = 2; i < lines.length; i++) await drawer(page).getByRole('button', { name: 'Add line' }).click()
  for (const [i, [acc, dr, cr]] of lines.entries()) {
    await page.getByLabel(`Account line ${i + 1}`, { exact: true }).selectOption(acc)
    if (dr) await page.getByTestId(`jv-dr-${i}`).fill(dr); if (cr) await page.getByTestId(`jv-cr-${i}`).fill(cr)
  }
}
const USD_LINES: [string, string, string][] = [['6300', '1000.50', ''], ['6700', '250', ''], ['1110', '', '1250.50']]

test.describe.configure({ mode: 'serial' })
test.use({ actionTimeout: 10_000 })
test.beforeEach(async ({ page }) => {
  forgetBranches(); page.on('pageerror', e => { throw e })
  // as users have it: Save leaves a draft, Submit posts it
  await page.addInitScript(() => { if (location.protocol.startsWith('http')) localStorage.removeItem('profix.e2e.submitDrafts') })
})
let sid = '', shjSid = '', retId = ''
const newest = async (page: Page, memo: string) => ((await get(page, '/journals')) as unknown as Row[]).find(l => l.narration === memo || l.memo === memo)

test('accountant: a dollar journal is saved, submitted and shown in dollars and AED at every step', async ({ page }) => {
  await signIn(page, 'arjun'); await send(page, 'put', '/fx-rates', { currency: 'USD', date: day(), rate: '3.6725' })
  await fillJournal(page, `DEWA bill, guarantee in dollars ${T}`, 'BR-DXB', USD_LINES, ['USD', '3.6725'])
  await expect(page.getByTestId('jv-diff')).toContainText('USD 1,250.50'); await shot(page, '01-typing-the-journal')
  await page.getByTestId('jv-save').click()
  const lines = page.getByTestId('pdraft-lines'); await expect(lines).toBeVisible()
  for (const t of ['USD 1,000.50', 'USD 250.00', 'USD 1,250.50', '3,674.34', '918.13', '4,592.47']) await expect(drawer(page)).toContainText(t)
  await expect(page.getByTestId('fx-line')).toContainText('3.6725'); await expect(page.getByTestId('fx-line')).toContainText('USD 1,250.50')
  await expect(page.getByTestId('pdraft-submit')).toHaveCount(1); expect(await wrong(page)).toEqual([]); await shot(page, '02-saved-draft')
  await page.getByTestId('pdraft-submit').click()
  await expect(page.getByTestId('jv-fx-lines')).toBeVisible({ timeout: 15_000 }); await expect(page.getByTestId('pdraft-submit')).toHaveCount(0)
  for (const t of ['USD 1,000.50', 'USD 250.00', '3,674.34', '918.13']) await expect(page.getByTestId('jv-fx-lines')).toContainText(t)
  await expect(page.getByTestId('jv-fx-lines-total')).toContainText('USD 1,250.50'); await expect(page.getByTestId('jv-fx-lines-total')).toContainText('4,592.47')
  await expect(page.getByTestId('jv-fx-amount')).toContainText('USD 1,250.50'); await expect(page.getByTestId('fx-line')).toContainText('3.6725')
  expect(await wrong(page)).toEqual([]); await shot(page, '03-posted-journal')
  await paper(page, 'journal-print', '04-printed-voucher', ['Journal Voucher', 'USD', '1,250.50', '3.6725', '4,592.47'])
  sid = JSON.parse(new URL(page.url()).searchParams.get('panel') ?? '{}').id ?? ''
  if (!sid) sid = (await newest(page, `DEWA bill, guarantee in dollars ${T}`))!.sourceId
  await expect(page.getByTestId('jv-fx-lines').locator('tbody tr').first()).toContainText('USD 1,000.50') // the lines in the order they were typed
  // opened again from the list, it is the same
  await page.goto('about:blank'); await page.goto('/#/finance/journal'); await ready(page)
  const row = page.getByRole('row', { name: new RegExp(`DEWA bill, guarantee in dollars ${T}`) }).first(); await expect(row).toContainText('USD 1,000.50'); await shot(page, '05-journal-list', row)
  await row.locator('td').first().click(); await expect(page.getByTestId('jv-fx-lines-total')).toContainText('USD 1,250.50')
})

test('accountant: at Sharjah with a weak currency the typed amounts come back exactly; an AED journal is as before', async ({ page }) => {
  await signIn(page, 'arjun')
  await send(page, 'put', '/fx-rates', { currency: 'PKR', date: day(), rate: '0.013' })
  shjSid = (await send(page, 'post', '/journals', { date: day(), narration: `Courier ${T}`, branchId: 'BR-SHJ', lines: [{ account: '6300', debit: '10000.37' }, { account: '1110', credit: '10000.37' }], fx: { currency: 'PKR', rate: '0.013' } })).sourceId
  await open(page, { kind: 'journal', id: shjSid }); await expect(page.getByTestId('jv-fx-lines-total')).toContainText('PKR 10,000.37'); await expect(page.getByTestId('jv-fx-lines-total')).toContainText('130.00')
  await fillJournal(page, `Petty cash ${T}`, 'BR-SHJ', [['6300', '80', ''], ['1110', '', '80']]); await page.getByTestId('jv-save').click()
  await expect(page.getByTestId('pdraft-lines')).toContainText('80.00'); await expect(page.getByTestId('fx-line')).toHaveCount(0)
  await page.getByTestId('pdraft-submit').click(); await expect(page.getByTestId('journal-print')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByTestId('jv-fx-lines')).toHaveCount(0); await expect(page.getByTestId('jv-fx-amount')).toHaveCount(0); await expect(drawer(page)).not.toContainText('USD'); await shot(page, '06-aed-journal-unchanged')
})

test('owner: a dollar journal set to repeat stays in dollars, also after it is edited', async ({ page }) => {
  await signIn(page, 'layla')
  await fillJournal(page, `Hosting ${T}`, 'BR-DXB', [['6300', '100', ''], ['1110', '', '100']], ['USD', '3.6725'])
  await page.getByTestId('jv-recur-on').check(); await page.getByTestId('jv-save').click(); await expect(page.locator('.toast').last()).not.toHaveClass(/err/)
  let p: Row | undefined
  await expect.poll(async () => { const r = await get(page, '/recurring'); p = ((Array.isArray(r) ? r : r.rows ?? r.profiles) as Row[]).find(x => JSON.stringify(x).includes(`Hosting ${T}`)); return p?.currency }).toBe('USD')
  await page.goto('about:blank'); await page.goto('/#/finance/recurring'); await ready(page); await page.getByTestId('rec-list').getByText(p!.no ?? p!.docNo).first().click()
  await expect(page.getByTestId('rec-fx')).toContainText('USD 100.00'); await expect(page.getByTestId('rec-detail')).toContainText('367.25'); await shot(page, '07-repeating-journal', page.getByTestId('rec-detail'))
  await page.getByTestId('rec-edit').click(); await expect(page.getByTestId('rec-journal')).toContainText('(USD)')
  await page.getByTestId('rec-dr-0').fill('120'); await page.getByTestId('rec-journal').locator('input.amt').last().fill('120')
  await shot(page, '08-repeating-journal-edit', page.getByTestId('rec-journal')); await page.getByTestId('rec-save').click()
  await expect(page.getByTestId('rec-fx')).toContainText('USD 120.00')
})

test('owner: a dollar purchase return prints a debit note with its dollars and rate', async ({ page }) => {
  await signIn(page, 'layla')
  const s = await send(page, 'post', '/suppliers', { name: `Dollar Supplies ${T}`, currency: 'USD', allowedCurrencies: ['USD', 'AED'], creditDays: 30 })
  const po = await send(page, 'post', '/purchase-orders', { supplierId: s.id, wh: 'WH-SHJ', date: day(), lines: [{ sku: 'LED-12', qty: '10', unitPrice: '37' }], fx: { currency: 'USD', rate: '3.7' } })
  if (po.status === 'draft') await send(page, 'post', `/purchase-orders/${po.id}/confirm`)
  await send(page, 'post', `/purchase-orders/${po.id}/receive`, { date: day(), lines: [{ lineNo: 1, qty: '6' }] })
  retId = (await send(page, 'post', '/purchase-returns', { poId: po.id, date: day(), reason: 'Damaged in transit', lines: [{ lineNo: 1, qty: '2' }] })).id
  await open(page, { kind: 'prn', id: retId }); await paper(page, 'prn-print', '09-debit-note-print', ['Debit Note', 'USD', '3.7'])
})

for (const [w, h] of [[390, 844], [360, 740]] as const) test(`phone ${w}: the draft, the journal, the list and the voucher fit, with both currencies`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: h }); await signIn(page, 'arjun')
  await fillJournal(page, `Phone journal ${w} ${T}`, 'BR-SHJ', USD_LINES, ['USD', '3.6725']); await page.getByTestId('jv-save').click()
  await expect(page.getByTestId('pdraft-lines')).toContainText('USD 1,000.50'); expect(await wrong(page)).toEqual([]); await shot(page, `phone${w}-1-draft`, page.getByTestId('pdraft-lines'))
  await page.getByTestId('pdraft-submit').click(); const t = page.getByTestId('jv-fx-lines'); await expect(t).toBeVisible({ timeout: 15_000 })
  await expect(t).toContainText('3,674.34'); expect(await wrong(page)).toEqual([]); await shot(page, `phone${w}-2-journal-top`); await shot(page, `phone${w}-3-journal-lines`, page.getByTestId('jv-fx-lines-total'))
  await paper(page, 'journal-print', `phone${w}-4-voucher`, ['USD', '4,592.47'])
  await page.goto('about:blank'); await page.goto('/#/finance/journal'); await ready(page); const amt = page.locator('main .fx-amt:visible').first(); await expect(amt).toContainText('USD')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1); await shot(page, `phone${w}-5-list`, amt)
  await page.goto('/#/finance/recurring'); await page.getByTestId('rec-list').getByText(/Hosting/).first().click(); await expect(page.getByTestId('rec-fx')).toBeVisible()
  const cut = await page.getByTestId('rec-detail').locator('table.dt').first().evaluate(t => { const w = t.closest('.table-wrap') ?? t; return w.scrollWidth - w.clientWidth }); expect(cut).toBeLessThanOrEqual(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1); await shot(page, `phone${w}-6-repeating`, page.getByTestId('rec-upcoming'))
})

test('Arabic: both currencies on a computer and a phone, nothing cut', async ({ page }) => {
  await signIn(page, 'layla'); await page.getByTestId('lang-toggle').click(); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  for (const [w, h] of [[1440, 900], [390, 844]] as const) {
    await page.setViewportSize({ width: w, height: h }); await open(page, { kind: 'journal', id: sid }); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await expect(page.getByTestId('jv-fx-lines-total')).toContainText('1,250.50'); expect(await wrong(page)).toEqual([]); await shot(page, `arabic-${w}-journal`, page.getByTestId('jv-fx-lines-total'))
  }
})

test('sales, warehouse and HR may not read journals or the foreign amounts', async ({ page }) => {
  for (const who of ['aisha', 'yousuf', 'mariam']) { await signIn(page, who); expect((await page.request.get(`/api/journals?sourceId=${sid}`)).status(), who).toBe(403); await page.goto('/#/finance/journal'); await page.reload(); await ready(page); await expect(page.getByTestId('journal-new')).toHaveCount(0) }
})
