import { test, expect, type Page } from '@playwright/test'
import { forgetBranches } from './branch-memory'

/* 21 Dec (client: "can the customer decline partially? one line accepted and one declined, 10 accepted and 5 declined;
   default everything accepted, with multi selection to accept and decline"): Make sales order on a quotation first opens
   a popup with every quoted line accepted. Lines are ticked and declined or accepted together, or a line is declined in
   part by its quantity, each with a reason. The order opens with the accepted quantities; the quotation keeps what was
   declined, and CRM Reports lists declined lines by reason. Screenshots to SHOTS_DIR. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const drawer = (page: Page) => page.locator('.drawer').last()
const toast = (page: Page) => page.locator('.toast').last()
const api = async <T,>(page: Page, method: 'GET' | 'POST', path: string, data?: unknown) => {
  const r = method === 'GET' ? await page.request.get(`/api${path}`) : await page.request.post(`/api${path}`, { data })
  expect(r.ok(), `${method} ${path}: ${await r.text()}`).toBeTruthy()
  return await r.json() as T
}
type Q = { id: string; docNo: string; status: string; lines: { lineNo: number; sku: string; qty: string; net: string }[]; declines?: { lineNo: number; sku: string; qty: string; value: string; reason: string }[] }
const quote = (page: Page) => api<Q>(page, 'POST', '/quotations', { customerId: 'c1', branchId: 'BR-DXB', wh: 'WH-DXB-MAIN',
  lines: [{ sku: 'LED-12', qty: 15, unitPrice: '40' }, { sku: 'MCB-32', qty: 4, unitPrice: '25' }, { sku: 'TUB-T8', qty: 6, unitPrice: '12' }] })
const openQuote = async (page: Page, q: Q) => {
  await page.goto('/#/sales/quotations'); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' })
  // on a phone the status tabs are folded away and every open quotation is listed
  const tab = page.getByRole('tab', { name: /^Ready to send/ })
  // the list may start on Draft when drafts exist; on a phone that tab sits behind Filters, so open it there
  if (!await tab.isVisible()) await page.getByRole('button', { name: 'Filters' }).click()
  await tab.click()
  // a long list pages its rows: find the quotation by its number
  await page.getByRole('textbox', { name: 'Filter Quotations' }).fill(q.docNo)
  await page.getByRole('cell', { name: q.docNo, exact: true }).click()
  await expect(drawer(page).getByTestId('quote-accept')).toBeVisible()
}
const ln = (q: Q, sku: string) => q.lines.find(l => l.sku === sku)!.lineNo

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => forgetBranches())

let partQuote: Q
test('sales: every line starts accepted; one line declined in part, ticked lines declined and accepted together', async ({ page }) => {
  await signIn(page, 'aisha')
  const q = partQuote = await quote(page)
  await openQuote(page, q)
  await drawer(page).getByTestId('quote-accept').click()
  const pop = page.getByTestId('quote-accept-popup')
  await expect(pop).toBeVisible()
  for (const s of ['LED-12', 'MCB-32', 'TUB-T8']) await expect(pop.getByTestId(`qa-status-${ln(q, s)}`)).toHaveText('Accepted')
  await expect(pop.getByTestId('qa-continue')).toHaveText('Continue: all accepted')
  await expect(pop.getByTestId('qa-decline-sel')).toBeDisabled() // nothing ticked yet
  await shot(page, 'pd-01-accept-popup-all-accepted')
  // 10 of the 15 LED panels accepted, 5 declined: a reason is asked for before Continue
  await pop.getByTestId(`qa-dec-${ln(q, 'LED-12')}`).fill('5')
  await expect(pop.getByTestId(`qa-acc-${ln(q, 'LED-12')}`)).toHaveText('10')
  await expect(pop.getByTestId(`qa-status-${ln(q, 'LED-12')}`)).toHaveText('Part declined')
  await expect(pop.getByTestId('qa-continue')).toBeDisabled()
  await expect(pop.getByTestId('qa-why')).toContainText('Say why the customer declined')
  await pop.getByTestId(`qa-reason-${ln(q, 'LED-12')}`).fill('Customer has stock')
  // tick two lines and decline them with one reason, then take one back
  await pop.getByTestId(`qa-pick-${ln(q, 'MCB-32')}`).check()
  await pop.getByTestId(`qa-pick-${ln(q, 'TUB-T8')}`).check()
  await pop.getByTestId('qa-bulk-reason').fill('Price too high')
  await expect(pop.getByTestId('qa-decline-sel')).toHaveText('Decline ticked (2)')
  await pop.getByTestId('qa-decline-sel').click()
  for (const s of ['MCB-32', 'TUB-T8']) await expect(pop.getByTestId(`qa-status-${ln(q, s)}`)).toHaveText('Declined')
  await expect(pop.getByTestId(`qa-reason-${ln(q, 'TUB-T8')}`)).toHaveValue('Price too high')
  await pop.getByTestId(`qa-pick-${ln(q, 'TUB-T8')}`).check()
  await pop.getByTestId('qa-accept-sel').click()
  await expect(pop.getByTestId(`qa-status-${ln(q, 'TUB-T8')}`)).toHaveText('Accepted')
  await expect(pop.getByTestId('qa-continue')).toBeEnabled()
  await expect(pop.getByTestId('qa-continue')).toHaveText('Continue with the accepted lines')
  await shot(page, 'pd-02-accept-popup-part-declined')
  await pop.getByTestId('qa-continue').click()
  // the order opens with what was accepted: 10 LED panels and the 6 tubes; the breakers are left out
  await expect(page.getByTestId('so-from-quote')).toBeVisible()
  await expect(page.getByTestId('so-declined')).toContainText('5 of 15 declined')
  await expect(page.getByTestId('so-declined')).toContainText('Price too high')
  await expect(drawer(page).getByTestId('qty-LED-12')).toHaveValue('10')
  await expect(drawer(page).getByTestId('qty-TUB-T8')).toHaveValue('6')
  await expect(drawer(page).getByTestId('qty-MCB-32')).toHaveCount(0)
  await shot(page, 'pd-03-order-with-accepted-lines')
  await page.getByTestId('so-save').click()
  await expect(toast(page)).toContainText(new RegExp(`${q.docNo} partly accepted\\. Sales order SO-\\S+ saved as a draft with the accepted lines`))
  await expect(toast(page)).not.toHaveClass(/err/)
  const soNo = (await toast(page).innerText()).match(/(SO-[\w-]+)/)![1]!
  const so = (await api<{ id: string; docNo: string }[]>(page, 'GET', '/sales-orders')).find(o => o.docNo === soNo)!
  const sd = await api<{ lines: { sku: string; qty: string }[] }>(page, 'GET', `/sales-orders/${so.id}`)
  expect(sd.lines.map(l => [l.sku, Number(l.qty)]).sort()).toEqual([['LED-12', 10], ['TUB-T8', 6]])
  const qd = await api<Q>(page, 'GET', `/quotations/${q.id}`)
  expect(qd.status).toBe('accepted')
  expect(qd.declines!.map(x => [x.sku, Number(x.qty), x.reason])).toEqual([['LED-12', 5, 'Customer has stock'], ['MCB-32', 4, 'Price too high']])
  // the quoted lines are unchanged; the declined value is the quoted net of what was declined
  expect(qd.lines.map(l => Number(l.qty))).toEqual([15, 4, 6])
  const net = (s: string) => Number(q.lines.find(l => l.sku === s)!.net)
  expect(qd.declines!.map(x => Number(x.value).toFixed(2))).toEqual([(net('LED-12') * 5 / 15).toFixed(2), net('MCB-32').toFixed(2)])
})

test('sales: the quotation shows Partly accepted with the declined lines; no accept button any more', async ({ page }) => {
  await signIn(page, 'aisha')
  await page.goto('/#/sales/quotations'); await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
  await page.getByRole('combobox', { name: 'Branch' }).selectOption({ label: 'Dubai' })
  const tab = page.getByRole('tab', { name: /^Accepted/ })
  if (await tab.count()) await tab.click()
  await page.getByRole('cell', { name: partQuote.docNo, exact: true }).click()
  const box = drawer(page).getByTestId('quote-declines')
  await expect(box).toContainText('Partly accepted')
  await expect(box.getByTestId(`quote-decline-${ln(partQuote, 'LED-12')}`)).toContainText('Customer has stock')
  await expect(box.getByTestId(`quote-decline-${ln(partQuote, 'MCB-32')}`)).toContainText('Price too high')
  await expect(drawer(page).getByTestId('quote-accept')).toHaveCount(0)
  await expect(drawer(page).getByTestId('quote-decline')).toHaveCount(0)
  await shot(page, 'pd-04-quotation-partly-accepted')
})

test('sales: every line declined cannot continue (use Customer declined); Cancel leaves the quotation open', async ({ page }) => {
  await signIn(page, 'aisha')
  const q = await quote(page)
  await openQuote(page, q)
  await drawer(page).getByTestId('quote-accept').click()
  const pop = page.getByTestId('quote-accept-popup')
  await pop.getByTestId('qa-pick-all').check()
  await pop.getByTestId('qa-bulk-reason').fill('Bought elsewhere')
  await pop.getByTestId('qa-decline-sel').click()
  await expect(pop.getByTestId('qa-continue')).toBeDisabled()
  await expect(pop.getByTestId('qa-why')).toContainText('Every line is declined')
  await shot(page, 'pd-05-every-line-declined')
  await pop.getByTestId('qa-cancel').click()
  await expect(pop).toHaveCount(0)
  await expect(drawer(page).getByTestId('quote-decline')).toBeVisible()
  expect((await api<Q>(page, 'GET', `/quotations/${q.id}`)).status).toBe('ready')
  // all accepted (nothing declined): the order opens with every quoted line, as before
  await drawer(page).getByTestId('quote-accept').click()
  await page.getByTestId('qa-continue').click()
  await expect(page.getByTestId('so-from-quote')).toBeVisible()
  await expect(page.getByTestId('so-declined')).toHaveCount(0)
  for (const s of ['LED-12', 'MCB-32', 'TUB-T8']) await expect(drawer(page).getByTestId(`qty-${s}`)).toBeVisible()
})

test('sales on a phone: the accept popup fits and declines a line', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'aisha')
  const q = await quote(page)
  await openQuote(page, q)
  await drawer(page).getByTestId('quote-accept').click()
  const pop = page.getByTestId('quote-accept-popup')
  await pop.getByTestId(`qa-dec-${ln(q, 'MCB-32')}`).fill('4')
  await pop.getByTestId(`qa-reason-${ln(q, 'MCB-32')}`).fill('Not needed now')
  await expect(pop.getByTestId(`qa-status-${ln(q, 'MCB-32')}`)).toHaveText('Declined')
  const w = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(w).toBeLessThanOrEqual(392)
  await shot(page, 'pd-06-phone-accept-popup')
  await pop.getByTestId('qa-continue').click()
  await page.getByTestId('so-save').click()
  await expect(toast(page)).toContainText(`${q.docNo} partly accepted`)
})

test('owner and finance see declined lines by reason in CRM Reports; HR cannot read them', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto('/#/crm/reports')
  const rep = page.getByTestId('crm-rep-qdecl')
  await expect(rep).toContainText('Price too high')
  await expect(rep).toContainText('Customer has stock')
  await expect(page.getByTestId('crm-rep-qdecl-lines')).toContainText(partQuote.docNo)
  await shot(page, 'pd-07-crm-report-declined-by-reason')
  // a row opens its quotation
  await page.getByTestId('crm-rep-qdecl-lines').getByRole('cell', { name: partQuote.docNo, exact: true }).first().click()
  await expect(drawer(page).getByTestId('quote-declines')).toBeVisible()
  await signIn(page, 'arjun')
  const fin = await api<{ byReason: { reason: string }[] }>(page, 'GET', '/quotations/declined')
  expect(fin.byReason.map(r => r.reason)).toContain('Price too high')
  await signIn(page, 'mariam')
  expect((await page.request.get('/api/quotations/declined')).status()).toBe(403)
  await signIn(page, 'yousuf')
  const wh = await page.request.post(`/api/quotations/${partQuote.id}/convert`, { data: { declines: [] } })
  expect(wh.status()).toBe(403)
})
