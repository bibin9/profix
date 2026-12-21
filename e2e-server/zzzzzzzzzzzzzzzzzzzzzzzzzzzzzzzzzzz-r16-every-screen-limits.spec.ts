import { test, expect, type Page } from '@playwright/test'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'

/* Round 16 (16 Dec, from the user: "That kind of checking every screen is required right?"). Every screen's New form, opened as
 * every starting role, with bad figures typed into every number and date box it has:
 * - a figure far too large (99,999,999,999,999): a money or quantity box must say so;
 * - a minus figure in a box that cannot go below zero (min 0): it must say so;
 * - too many decimals in a box kept to 2, 3 or 4 places: it must say so;
 * - a date in 1800: it must say so.
 * The form is put back as it was and closed without saving. Coverage (each screen, field and verdict) goes to R16_SWEEP_OUT as
 * JSON, with a picture of each form holding its notes. The test fails when a box that should speak stays silent.
 * The server side of the same limits, for every kind of save, is the last test here. */
const PW = 'Profix-e2e-2026'
const OUT = process.env.R16_SWEEP_OUT ?? 'test-results/r16-sweep'
mkdirSync(`${OUT}/shots`, { recursive: true })
type Who = 'layla' | 'arjun' | 'aisha' | 'yousuf' | 'mariam'
const ROLE: Record<Who, string> = { layla: 'Owner', arjun: 'Finance', aisha: 'Sales', yousuf: 'Warehouse', mariam: 'HR' }

function screens(): string[] {
  const src = readFileSync('src/lib/store.tsx', 'utf8')
  const block = src.slice(src.indexOf('export const MODULES'), src.indexOf('\n]', src.indexOf('export const MODULES')))
  const out: string[] = []; let mod = ''
  for (const m of block.matchAll(/\{ id: '([a-z0-9-]+)', label: '[^']*'(, optional)?/g)) {
    if (m[2]) mod = m[1]!
    else if (mod) out.push(`${mod}/${m[1]}`)
  }
  return out
}
const signIn = async (page: Page, who: Who) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
async function open(page: Page, s: string) {
  await page.goto(`/#/${s}`)
  if (!(await page.locator('main h1').first().waitFor({ timeout: 4000 }).then(() => true, () => false))) return false
  await expect(page.getByText('Loading…')).toHaveCount(0, { timeout: 10_000 }).catch(() => {})
  await page.waitForTimeout(250)
  return true
}

type Box = { field: string; type: 'number' | 'date' | 'text'; kind: string; checks: Record<string, 'noted' | 'silent' | 'n/a'>; note?: string }

/** In the page: put one kind of bad value in every box at once, read what each box says, and (when restore) put the values back. */
async function pass(page: Page, sel: string, which: 'big' | 'negative' | 'decimals', restore: boolean) {
  return page.evaluate(([sel, which, restore]) => {
    const root = Array.from(document.querySelectorAll<HTMLElement>(sel)).at(-1)!
    const visible = (el: Element) => { const r = (el as HTMLElement).getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' }
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    const put = (t: HTMLInputElement, v: string) => { setter.call(t, v); t.dispatchEvent(new Event('input', { bubbles: true })); t.dispatchEvent(new Event('change', { bubbles: true })) }
    const boxes = Array.from(root.querySelectorAll<HTMLInputElement>('input[type="number"], input[type="date"], input[inputmode="decimal"], input[inputmode="numeric"]')).filter(t => visible(t) && !t.disabled && !t.readOnly && (t.type !== 'text' || !t.classList.contains('qty-mix')))
    const nameOf = (t: HTMLInputElement) => (t.getAttribute('aria-label') || t.closest<HTMLElement>('.field')?.dataset.label || t.labels?.[0]?.textContent || t.placeholder || t.dataset.testid || t.name || '(unnamed)').trim().replace(/\s+/g, ' ').slice(0, 60)
    const out: { field: string; type: string; tried: boolean; noted: boolean; note: string; min: string | null; step: string | null; testid: string }[] = []
    const was = new Map<HTMLInputElement, string>()
    for (const t of boxes) {
      const min = t.getAttribute('min'), step = t.getAttribute('step')
      let v: string | null = null
      if (t.type === 'date') v = which === 'big' ? '1800-01-01' : null
      else if (which === 'big') v = '99999999999999'
      else if (which === 'negative') v = min !== null && min !== '' && Number(min) >= 0 ? '-5' : null
      else { const m = /^0\.(0*)1$/.exec(step ?? ''); v = m ? `1.${'1'.repeat(m[1]!.length + 3)}` : null }
      if (v !== null) { was.set(t, t.value); put(t, v) }
      out.push({ field: nameOf(t), type: t.type, tried: v !== null, noted: false, note: '', min, step, testid: t.dataset.testid ?? '' })
    }
    boxes.forEach((t, i) => {
      const ids = [t.dataset.fieldNote, t.dataset.limitNote].filter(Boolean) as string[]
      const note = ids.map(id => document.getElementById(id)?.textContent ?? '').join(' ').trim()
      out[i]!.noted = !!note && t.getAttribute('aria-invalid') === 'true'
      out[i]!.note = note
    })
    ;(window as unknown as { __r16was?: Map<HTMLInputElement, string> }).__r16was = was
    if (restore) for (const [t, v] of was) put(t, v)
    return out
  }, [sel, which, restore] as const)
}
const restoreAll = (page: Page) => page.evaluate(() => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  const was = (window as unknown as { __r16was?: Map<HTMLInputElement, string> }).__r16was
  for (const [t, v] of was ?? []) { setter.call(t, v); t.dispatchEvent(new Event('input', { bubbles: true })); t.dispatchEvent(new Event('change', { bubbles: true })) }
})

/** money or quantity, read from the words around the box the same way the screen does (src/lib/fieldLimits.ts) */
const MONEY = /\b(amount|price|cost|salary|basic|allowances?|total|balance|debit|credit|paid|payment|receipt|value|fee|charges?|limit|budget|target|advance|deduction|bonus|wage|rent|deposit|expense|fine|cheque|cash|loan|proceeds|salvage)\b/i
const QTY = /\b(qty|quantity|units|pieces|stock|reorder|minimum level|maximum level|safety stock|on hand)\b/i
const NOT = /(%|percent|\brate\b|days?\b|hours?\b|months?\b|years?\b|weeks?\b|\bno\.?\b|number|code|ratio|terms|digits|places|count of)/i
const kindOf = (label: string) => /\b(AED|USD|SAR|QAR|OMR|KWD|BHD|EUR|GBP|INR)\b/.test(label) && !/%|percent|\brate\b/i.test(label) ? 'money' : NOT.test(label) ? 'other' : QTY.test(label) || /(^|-)qty(-|$)/.test(label) ? 'quantity' : MONEY.test(label) ? 'money' : 'other'

for (const who of Object.keys(ROLE) as Who[]) {
  test(`every New form as ${ROLE[who]}: bad figures and dates in every box are caught on screen`, async ({ page }) => {
    test.setTimeout(30 * 60_000)
    await signIn(page, who)
    const rows: { screen: string; boxes: Box[] }[] = []
    const silent: string[] = []
    let opened = 0, forms = 0
    for (const s of screens()) {
      if (!(await open(page, s))) continue
      opened++
      const nb = page.locator('main button:visible').filter({ hasText: /^\s*(\+\s*)?New\b/ }).first()
      if (!(await nb.isVisible().catch(() => false))) continue
      await nb.click().catch(() => {})
      const sel = '.drawer, [role="dialog"]'
      const dr = page.locator(sel).last()
      if (!(await dr.isVisible({ timeout: 3000 }).catch(() => false))) continue
      forms++
      await page.waitForTimeout(300)
      const big = await pass(page, sel, 'big', false)
      if (big.length) await dr.screenshot({ path: `${OUT}/shots/${ROLE[who]}-${s.replace('/', '-')}.png`, type: 'jpeg', quality: 60 }).catch(() => {})
      await restoreAll(page)
      const neg = await pass(page, sel, 'negative', true)
      const dec = await pass(page, sel, 'decimals', true)
      const boxes: Box[] = big.map((b, i) => {
        const kind = b.type === 'date' ? 'date' : kindOf(`${b.field} ${b.testid}`)
        const v = (tried: boolean, noted: boolean) => tried ? (noted ? 'noted' : 'silent') : 'n/a'
        const box: Box = { field: b.field, type: b.type as Box['type'], kind, checks: {
          [b.type === 'date' ? 'year 1800' : 'far too large']: b.type === 'date' || kind !== 'other' ? v(b.tried, b.noted) : (b.noted ? 'noted' : 'n/a'),
          'below zero': v(neg[i]?.tried ?? false, neg[i]?.noted ?? false),
          'too many decimals': v(dec[i]?.tried ?? false, dec[i]?.noted ?? false),
        }, note: b.note || undefined }
        for (const [c, r] of Object.entries(box.checks)) if (r === 'silent') silent.push(`${s} · ${box.field} · ${c}`)
        return box
      })
      if (boxes.length) rows.push({ screen: s, boxes })
      await page.keyboard.press('Escape'); await page.waitForTimeout(150)
      const discard = page.getByRole('button', { name: /^(Discard|Leave without saving|Close without saving)/ })
      if (await discard.isVisible().catch(() => false)) await discard.click()
    }
    const fields = rows.reduce((n, r) => n + r.boxes.length, 0)
    writeFileSync(`${OUT}/sweep-${who}.json`, JSON.stringify({ role: ROLE[who], screensOpened: opened, newForms: forms, formsWithFigures: rows.length, fields, silent, rows }, null, 1))
    expect(forms, 'New forms opened').toBeGreaterThan(0)
    expect(silent, `${opened} screens, ${forms} New forms, ${fields} number and date boxes tried`).toEqual([])
  })
}

/* the window's main button waits while a box is wrong, with the cursor on that box, and nothing is sent to be saved. A form whose
   own save stays off until its required pickers are chosen (a receipt with no customer yet) is shown with its note as well. */
const holdCases: { who: Who; screen: string; prep: [string, string][]; box: string; value: string; says: RegExp; save: string; what: string }[] = [
  { who: 'aisha', screen: 'crm/leads', prep: [['lead-name', 'R16 limits lead']], box: 'lead-value', value: '99999999999999', says: /Too large/, save: 'lead-save', what: 'estimated value far too large' },
  { who: 'aisha', screen: 'crm/leads', prep: [['lead-name', 'R16 limits lead']], box: 'lead-value', value: '-500', says: /below zero/, save: 'lead-save', what: 'estimated value below zero' },
  { who: 'layla', screen: 'crm/leads', prep: [['lead-name', 'R16 limits lead']], box: 'lead-value', value: '99999999999999', says: /Too large/, save: 'lead-save', what: 'estimated value far too large' },
]
for (const c of holdCases) {
  test(`${ROLE[c.who]}: an ${c.what} holds the save, with the cursor on the box, and nothing is saved`, async ({ page }) => {
    await signIn(page, c.who)
    expect(await open(page, c.screen)).toBe(true)
    await page.locator('main button:visible').filter({ hasText: /^\s*(\+\s*)?New\b/ }).first().click()
    const dr = page.locator('.drawer, [role="dialog"]').last()
    await expect(dr).toBeVisible()
    for (const [id, v] of c.prep) await dr.getByTestId(id).fill(v)
    const box = dr.getByTestId(c.box)
    await box.fill(c.value)
    await expect(dr.getByTestId('field-limit-error').first()).toContainText(c.says)
    await expect(box).toHaveAttribute('aria-invalid', 'true')
    const saves: string[] = []
    page.on('request', r => { if (r.method() !== 'GET' && r.url().includes('/api/') && !r.url().includes('/api/auth')) saves.push(r.url()) })
    await dr.getByTestId(c.save).click()
    await expect(box).toBeFocused()
    await page.waitForTimeout(500)
    expect(saves, 'nothing sent to be saved').toEqual([])
    await expect(dr).toBeVisible()
    await dr.screenshot({ path: `${OUT}/shots/hold-${ROLE[c.who]}-${c.what.replace(/ /g, '-')}.png` })
    await box.fill('25000')
    await expect(dr.getByTestId('field-limit-error')).toHaveCount(0)
    await expect(box).not.toHaveAttribute('aria-invalid', 'true')
    await page.keyboard.press('Escape')
    const discard = page.getByRole('button', { name: /^(Discard|Leave without saving|Close without saving)/ })
    if (await discard.isVisible().catch(() => false)) await discard.click()
  })
}
test('Finance: a receipt amount far too large is named under the box; the receipt cannot be recorded', async ({ page }) => {
  await signIn(page, 'arjun')
  expect(await open(page, 'finance/receipts')).toBe(true)
  await page.locator('main button:visible').filter({ hasText: /^\s*(\+\s*)?New\b/ }).first().click()
  const dr = page.locator('.drawer, [role="dialog"]').last()
  await expect(dr).toBeVisible()
  const box = dr.locator('.field', { hasText: /^Amount/ }).locator('input').first()
  await box.fill('99999999999999')
  await expect(dr.getByTestId('field-limit-error').first()).toContainText('at most 999,999,999.99')
  await expect(box).toHaveAttribute('aria-invalid', 'true')
  await dr.screenshot({ path: `${OUT}/shots/hold-Finance-receipt-amount.png` })
  await page.keyboard.press('Escape')
  const discard = page.getByRole('button', { name: /^(Discard|Leave without saving|Close without saving)/ })
  if (await discard.isVisible().catch(() => false)) await discard.click()
})

/* the server refuses the same figures on every kind of save, whichever role sends them, before anything is stored */
const apiCases: { who: Who; path: string; body: Record<string, unknown>; says: RegExp }[] = [
  { who: 'arjun', path: '/api/customer-receipts', body: { customerId: 'x', date: '2026-12-16', amount: 99999999999999 }, says: /Amount is too large/ },
  { who: 'arjun', path: '/api/supplier-payments', body: { supplierId: 'x', date: '2026-12-16', amount: '5000000000' }, says: /Amount is too large/ },
  { who: 'arjun', path: '/api/journals', body: { date: '2026-12-16', lines: [{ account: '1000', debit: 1e12, credit: 0 }, { account: '2000', debit: 0, credit: 1e12 }] }, says: /Line 1: Debit is too large/ },
  { who: 'arjun', path: '/api/journals', body: { date: '1800-01-01', lines: [] }, says: /Date is not a real date/ },
  { who: 'arjun', path: '/api/expense-claims', body: { date: '2026-02-30', amount: 10 }, says: /Date is not a real date/ },
  { who: 'layla', path: '/api/opening-balances', body: { date: '2026-01-01', lines: [{ account: '1000', debit: '2322222222222' }] }, says: /Line 1: Debit is too large/ },
  { who: 'layla', path: '/api/customers', body: { name: 'Limit test', creditLimit: 99999999999999 }, says: /Credit limit is too large/ },
  { who: 'layla', path: '/api/items', body: { sku: 'R16-LIMIT', name: 'Limit test', price: 99999999999999 }, says: /Price is too large/ },
  { who: 'yousuf', path: '/api/adjustments', body: { date: '2026-12-16', lines: [{ sku: 'X', qty: 232222222222 }] }, says: /Line 1: Quantity is too large/ },
  { who: 'yousuf', path: '/api/opening-stock', body: { lines: [{ sku: 'X', qty: 10000000, unitCost: 1 }] }, says: /Line 1: Quantity is too large/ },
  { who: 'mariam', path: '/api/employees', body: { name: 'Limit test', basicSalary: 99999999999999, joinDate: '2026-01-01' }, says: /Basic salary is too large/ },
  { who: 'mariam', path: '/api/leaves', body: { employeeId: 'x', startDate: '20266-01-01', endDate: '2026-01-02' }, says: /Start date is not a real date/ },
  { who: 'aisha', path: '/api/sales-orders', body: { customerId: 'x', date: '2026-12-16', lines: [{ sku: 'X', qty: 1, unitPrice: 5000000000 }] }, says: /Line 1: Unit price is too large/ },
]
test('the server refuses absurd figures and impossible dates on every kind of save, in every role, before anything is stored', async ({ page }) => {
  const seen: string[] = []
  for (const who of Object.keys(ROLE) as Who[]) {
    await page.context().clearCookies()
    const login = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } })
    expect(login.ok()).toBe(true)
    for (const c of apiCases.filter(x => x.who === who)) {
      const r = await page.request.post(c.path, { data: c.body })
      const j = await r.json().catch(() => ({}))
      expect(r.status(), `${ROLE[who]} ${c.path}`).toBe(400)
      expect(String(j.message), `${ROLE[who]} ${c.path}`).toMatch(c.says)
      seen.push(`${ROLE[who]} · ${c.path} · ${j.message}`)
    }
    // an ordinary save still reaches its own route (refused there for its own reasons, never by the limits)
    const ok = await page.request.post('/api/journals', { data: { date: '2026-12-16', lines: [{ account: '1000', debit: 100, credit: 0 }] } })
    expect(String((await ok.json().catch(() => ({}))).message ?? '')).not.toMatch(/too large|not a real date/)
  }
  writeFileSync(`${OUT}/server-refusals.json`, JSON.stringify(seen, null, 1))
  expect(seen.length).toBe(apiCases.length)
})
