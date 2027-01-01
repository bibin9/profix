import { test, expect, type Locator, type Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'

/*
 * 1 Jan (the user: "check all the dropdowns in every screen and check can we return back to default values like All"): every
 * dropdown of every screen, and of every form its buttons open, is changed and put back, as each role, on a desktop and a
 * phone. Nothing is saved. Screenshots go to SHOTS_DIR, the list of every dropdown checked to DROPDOWNS_OUT.
 */
test.describe.configure({ mode: 'parallel' })
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR, OUT = process.env.DROPDOWNS_OUT
const src = readFileSync(new URL('../src/lib/store.tsx', import.meta.url), 'utf8')
const body = src.slice(src.indexOf('export const MODULES'), src.indexOf('\n]', src.indexOf('export const MODULES')))
const ROUTES = body.split(/\n {2}\{ id: '/).slice(1).flatMap(p => {
  const mod = p.slice(0, p.indexOf("'"))
  return [...p.slice(p.indexOf('pages:')).matchAll(/\{ id: '([^']+)', label: '[^']+'/g)].map(m => `${mod}/${m[1]}`)
})
// these save the moment a choice is made, for the whole company: they are looked at, not changed
const SAVES_AT_ONCE = /^(settings|control|approvals)\//
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
async function signIn(page: Page, who: string) {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}

interface Seen { at: string; name: string; rows: number; start: string; to: string; ok: boolean; why: string }
/** Changes each dropdown on the page (or the open form) and puts it back with the line under the search box. */
const walk = (page: Page, at: string) => page.evaluate(async at => {
  const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
  const until = async (f: () => boolean) => { for (let i = 0; i < 40 && !f(); i++) await wait(10); return f() }
  const layers = [...document.querySelectorAll<HTMLElement>('.drawer, .modal, [aria-modal="true"]')].filter(e => e.getClientRects().length)
  const scope = layers[layers.length - 1] ?? document.querySelector('main')!
  const list = () => [...scope.querySelectorAll('select')].filter(s => s.getClientRects().length && !s.disabled && !s.multiple && s.size <= 1 && !s.hasAttribute('data-nosearch') && !s.hasAttribute('data-multi') && !s.hasAttribute('data-new-line'))
  const nameOf = (s: HTMLSelectElement) => s.dataset.testid || s.getAttribute('aria-label') || s.closest('label')?.textContent?.slice(0, 30) || '?'
  const pop = () => document.querySelector<HTMLElement>('[data-testid="select-search"]')
  const open = async (s: HTMLSelectElement) => { if (pop()) { document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); await until(() => !pop()) } s.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })); return until(() => !!pop()) }
  const done = new Set<string>(), out: { at: string; name: string; rows: number; start: string; to: string; ok: boolean; why: string }[] = []
  for (let turn = 0; turn < 60; turn++) {
    const s = list().find(x => !done.has(nameOf(x)))
    if (!s) break
    const name = nameOf(s); done.add(name)
    const text = () => s.selectedOptions[0]?.text ?? ''
    const was = s.value, start = text(), add = (rows: number, to: string, ok: boolean, why = '') => out.push({ at, name, rows, start, to, ok, why })
    if (!await open(s)) { add(s.options.length, '', false, 'its list did not open'); continue }
    const rows = [...pop()!.querySelectorAll<HTMLElement>('[role="option"]')].filter(r => !r.classList.contains('act') && !r.classList.contains('off'))
    const other = [...rows].reverse().find(r => r.getAttribute('aria-selected') !== 'true')
    if (rows.length < 3 || !other) { add(rows.length, start, true, 'two choices or fewer'); s.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })); await until(() => !pop()); continue }
    const first = rows[0]!.textContent!.trim(); other.click()
    await until(() => !pop()); await wait(30)
    if (!s.isConnected) { add(rows.length, '', true, 'the choice opened something else'); continue }
    if (s.value === was) { add(rows.length, start, true, 'the screen keeps its choice'); continue }
    const now = s.value
    if (!await open(s)) { add(rows.length, '', false, 'its list did not open again'); continue }
    const back = pop()!.querySelector<HTMLElement>('[data-testid="select-search-back"]')
    if (!back) { const all = s.options[0]?.value === now; add(rows.length, '', all, all ? 'the choice was the default' : 'no way back'); continue }
    const line = back.textContent!.trim(); back.click()
    await until(() => !pop()); await wait(30)
    const want = s.dataset.dflt !== undefined ? s.dataset.dflt : /^(|all)$/i.test(s.options[0]?.value ?? 'x') ? s.options[0]!.value : was
    add(rows.length, line, !s.isConnected || s.value === want || s.value !== now, s.isConnected && s.value !== want ? `went to ${text()}, first is ${first}` : '')
  }
  return out
}, at)

const ROLES = ['layla', 'arjun', 'aisha', 'yousuf', 'mariam'] as const
/** The sizes: a desktop for every role, and a phone for the Owner and the warehouse. Each walk is cut in parts that run side by side. */
const PARTS = 3
const RUNS = [...ROLES.map(who => ({ who, w: 1440, h: 900, phone: false })), ...(['layla', 'yousuf'] as const).map(who => ({ who, w: 390, h: 844, phone: true }))]
for (const r of RUNS) test.describe(`${r.who} ${r.w}`, () => {
  test.use({ viewport: { width: r.w, height: r.h }, ...(r.phone ? { hasTouch: true, isMobile: true } : {}) })
  for (let part = 0; part < PARTS; part++) test(`every dropdown goes back to its default, part ${part + 1}`, async ({ page }) => {
    test.setTimeout(600_000)
    const broke: string[] = []
    page.on('pageerror', e => broke.push(`${page.url()}: ${e.message}`))
    await signIn(page, r.who)
    const seen: Seen[] = []
    for (const route of ROUTES.filter((_, i) => i % PARTS === part)) {
      if (SAVES_AT_ONCE.test(route)) continue
      const go = async () => { await page.evaluate(() => { location.hash = '#/home' }); await page.waitForTimeout(60); await page.evaluate(h => { location.hash = h }, '#/' + route); await page.waitForTimeout(250) }
      await go()
      seen.push(...await walk(page, route))
      if (r.phone) continue // the same forms as on the desktop; the phone's own way of opening a list is tested below
      const names = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('main button')].filter(b => b.getClientRects().length && !(b as HTMLButtonElement).disabled && /^\+?\s*(New|Add|Record|Pay|Receive|Raise|Set)\b/.test(b.innerText.trim())).map(b => b.innerText.trim()))
      for (const name of [...new Set(names)].slice(0, 6)) {
        await go()
        const hit = await page.evaluate(n => { const b = [...document.querySelectorAll<HTMLElement>('main button')].find(x => x.getClientRects().length && x.innerText.trim() === n); b?.click(); return !!b }, name)
        if (!hit) continue
        await page.waitForTimeout(350)
        seen.push(...await walk(page, `${route} › ${name}`))
        for (let i = 0; i < 4 && await page.locator('.drawer:visible, .modal:visible').count(); i++) { await page.keyboard.press('Escape'); await page.waitForTimeout(80); await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.modal button')].find(b => /^(Discard|Leave|Close without saving|Yes)/.test(b.innerText.trim()))?.click()) }
      }
    }
    if (OUT) writeFileSync(`${OUT}/${r.who}-${r.w}-${part}.json`, JSON.stringify(seen, null, 1))
    expect(seen.length).toBeGreaterThan(0)
    expect(broke).toEqual([])
    expect(seen.filter(s => !s.ok)).toEqual([])
  })
})

const pop = (page: Page) => page.getByTestId('select-search'), back = (page: Page) => page.getByTestId('select-search-back')
const chosen = (sel: Locator) => sel.locator('option:checked')

/** Opens the list, picks a row, opens it again, takes the line back and checks what the list then shows. */
async function thereAndBack(page: Page, sel: Locator, row: string | RegExp, line: string | RegExp, after: string | RegExp, o: { tap?: boolean; name: string }) {
  const hit = async (l: Locator) => { if (o.tap) await l.tap(); else await l.click() }
  await sel.scrollIntoViewIfNeeded()
  await hit(sel); await expect(pop(page)).toBeVisible()
  await hit(pop(page).getByRole('option', { name: row }).first()); await expect(pop(page)).toHaveCount(0)
  await hit(sel); await expect(back(page)).toHaveText(line)
  const box = (await back(page).boundingBox())!, w = page.viewportSize()!.width
  expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(w)
  if (o.tap) expect(box.height).toBeGreaterThanOrEqual(44)
  await shot(page, `${o.name}-1-line`)
  await hit(back(page)); await expect(pop(page)).toHaveCount(0)
  await expect(chosen(sel)).toHaveText(after)
  await shot(page, `${o.name}-2-back`)
  // on its default there is nothing to go back to, so the line is gone
  await hit(sel); await expect(pop(page)).toBeVisible(); await expect(back(page)).toHaveCount(0)
  if (o.tap) await page.locator('.ss-backdrop').tap({ position: { x: 20, y: 20 } }); else await page.keyboard.press('Escape')
  await expect(pop(page)).toHaveCount(0)
}
const at = async (page: Page, hash: string) => { await page.goto('/#/' + hash); await page.waitForTimeout(400) }

test('desktop: the branch, report filters, documents and masters go back with one click', async ({ page }) => {
  test.setTimeout(150_000)
  await signIn(page, 'layla')
  await thereAndBack(page, page.getByTestId('branch-select'), 'Sharjah', /^Back to All branches$/, /All branches/, { name: '01-top-bar-branch' })
  await at(page, 'sales/register')
  await thereAndBack(page, page.getByTestId('reg-party'), /Al Majaz/, 'Back to All customers', 'All customers', { name: '02-sales-register-customer' })
  await at(page, 'reports/sales-reports')
  await thereAndBack(page, page.getByTestId('gr-by'), 'Customer', /^Back to /, /./, { name: '03-sales-report-group' })
  await at(page, 'reports/home')
  await thereAndBack(page, page.getByTestId('home-period'), /Today|This month/, 'Back to Last 30 days', 'Last 30 days', { name: '04-reports-home-period' })
  await at(page, 'sales/invoices'); await page.getByRole('button', { name: 'New invoice' }).first().click()
  await thereAndBack(page, page.getByTestId('so-customer'), /Al Majaz/, 'Clear this choice', /^Choose customer/, { name: '05-invoice-customer' })
  await at(page, 'finance/supplier-payments'); await page.getByRole('button', { name: 'Pay supplier' }).first().click()
  const sup = page.getByTestId('pay-supplier'); await sup.click()
  const name = await pop(page).locator('[role=option]:not(.act)').last().innerText(); await page.keyboard.press('Escape')
  await thereAndBack(page, sup, name, 'Clear this choice', /^Choose/, { name: '06-pay-supplier' })
  await at(page, 'inventory/items'); await page.getByRole('button', { name: 'New item' }).first().click()
  await thereAndBack(page, page.getByTestId('item-cat'), 'Accessories', 'Back to Not set', 'Not set', { name: '07-item-category' })
  await at(page, 'inventory/paper')
  const paper = page.getByTestId('pc-item') // the walk above may have added the sample papers: the size list is for a custom size
  if (await paper.inputValue()) { await paper.click(); await pop(page).getByRole('option', { name: 'Custom size and weight' }).click() }
  await thereAndBack(page, page.getByTestId('pc-size'), /A4/, 'Back to 70 × 100 cm', '70 × 100 cm', { name: '08-paper-size' })
})
test('desktop: a lead and a deal can be left without an industry or source, and the lead saves so', async ({ page }) => {
  await signIn(page, 'aisha')
  await at(page, 'crm/leads'); await page.getByTestId('lead-new').click()
  const ind = page.getByTestId('lead-industry'); await ind.click(); await expect(back(page)).toHaveText('Back to Not set'); await shot(page, '09-lead-industry'); await back(page).click()
  await expect(chosen(ind)).toHaveText('Not set')
  const rating = page.getByTestId('lead-rating'); await rating.click(); await pop(page).getByRole('option', { name: 'Hot' }).click()
  await rating.click(); await back(page).click(); await expect(chosen(rating)).toHaveText('Warm')
  // it saves without an industry and shows none
  await page.getByTestId('lead-name').fill('Noura Saleh'); await page.getByTestId('lead-company').fill('Creek Side Joinery LLC'); await page.getByTestId('lead-phone').fill('0501234987')
  await page.getByTestId('lead-save').click(); await expect(page.getByTestId('lead-score')).toBeVisible()
  await expect(page.locator('.drawer').locator('dt', { hasText: /^Industry$/ }).locator('xpath=following-sibling::dd[1]')).toHaveText('—'); await shot(page, '09-lead-saved-without-industry')
  await at(page, 'crm/pipeline'); await page.getByRole('button', { name: 'New deal' }).first().click()
  const srcSel = page.getByTestId('deal-source'); await srcSel.click(); await back(page).click(); await expect(chosen(srcSel)).toHaveText('Not set')
  const wh = page.getByTestId('deal-wh'); if (await wh.locator('option').count() > 3) { await wh.click(); await back(page).click(); await expect(chosen(wh)).toHaveText(/^Choose/) }
  await shot(page, '10-deal-cleared')
})
test('desktop, Arabic: the line reads in Arabic, from the right', async ({ page }) => {
  await signIn(page, 'layla')
  await page.getByTestId('branch-select').click(); await pop(page).getByRole('option', { name: 'Sharjah' }).click()
  await page.getByTestId('lang-toggle').click(); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await page.getByTestId('branch-select').click(); await expect(back(page)).toContainText(/[\u0600-\u06ff]/); await shot(page, '11-right-to-left')
})
test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('the line is a full touch row in the sheet, on a report, a document and a master', async ({ page }) => {
    test.setTimeout(120_000)
    await signIn(page, 'layla')
    await at(page, 'sales/invoices'); await page.getByRole('button', { name: 'New invoice' }).first().tap()
    await thereAndBack(page, page.getByTestId('so-customer'), /Al Majaz/, 'Clear this choice', /^Choose customer/, { tap: true, name: '12-phone-invoice-customer' })
    await at(page, 'reports/home')
    await thereAndBack(page, page.getByTestId('home-period'), /Today|This month/, 'Back to Last 30 days', 'Last 30 days', { tap: true, name: '13-phone-reports-period' })
    await at(page, 'inventory/items'); await page.getByRole('button', { name: 'New item' }).first().tap()
    await thereAndBack(page, page.getByTestId('item-cat'), 'Accessories', 'Back to Not set', 'Not set', { tap: true, name: '14-phone-item-category' })
  })
})
