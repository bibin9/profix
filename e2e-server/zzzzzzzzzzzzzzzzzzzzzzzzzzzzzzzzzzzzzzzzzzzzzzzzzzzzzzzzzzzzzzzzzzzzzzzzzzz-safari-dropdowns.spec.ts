import { test, expect, type Page } from '@playwright/test'

/* 27 Dec: "New customer receipt" in Safari: "Choose a customer with invoices due…" fell out of its box. Safari on a Mac drops the
   padding and the minimum height of a dropdown it draws itself (WebKit, RenderThemeMac::adjustMenuListButtonStyle), so the box
   could not grow. The test browser is not Safari: the page gets the same reset, and the rules kept for Safari are switched on. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(250); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const signIn = async (page: Page, who: string) => {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.locator('main')).toBeVisible({ timeout: 20_000 })
}
const choose = async (page: Page, id: string) => { await page.getByTestId('user-menu').click(); await page.getByTestId(id).click(); await page.keyboard.press('Escape') }
/** The page as Safari shows it. fix=false leaves out our own Safari rules: the fault as reported. */
const likeSafari = async (page: Page, fix = true) => {
  const n = await page.evaluate(on => {
    const rules = [...document.styleSheets].flatMap(s => { try { return [...s.cssRules] } catch { return [] } })
      .filter((r): r is CSSSupportsRule => r instanceof CSSSupportsRule && r.conditionText.includes('hanging-punctuation'))
    const own = document.createElement('style')
    own.textContent = on ? rules.flatMap(r => [...r.cssRules].map(x => x.cssText)).join('\n') : ''
    document.head.append(own)
    const reset = () => document.querySelectorAll('select').forEach(e => {
      if (getComputedStyle(e).appearance === 'none') return
      for (const [k, v] of [['padding', '0px'], ['line-height', 'normal']]) if (e.style.getPropertyPriority(k) !== 'important') e.style.setProperty(k, v, 'important')
      if (e.style.getPropertyPriority('min-height') !== 'important' ) e.style.setProperty('min-height', '18px', 'important')
    })
    reset(); new MutationObserver(reset).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] })
    return rules.length
  }, fix)
  expect(n, 'the rules for Safari are in the page').toBeGreaterThan(0)
}
/** every long choice stays inside its own dropdown */
const spills = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.ms-sel-text')].filter(t => t.offsetWidth).map(t => {
  const s = t.parentElement!.querySelectorAll('select'), sel = [...s].find(x => x.dataset.testid && `${x.dataset.testid}-full` === t.dataset.testid) ?? s[0]
  const a = sel.getBoundingClientRect(), b = t.getBoundingClientRect()
  return b.top < a.top - 1 || b.bottom > a.bottom + 1 || b.left < a.left - 1 || b.right > a.right + 1 ? `${t.textContent} (${Math.round(b.height)} in ${Math.round(a.height)})` : ''
}).filter(Boolean))
const openReceipt = async (page: Page, fix = true) => {
  await page.goto('/#/finance/receipts')
  await expect(page.locator('main').getByRole('button', { name: /Receive|New/ }).first()).toBeVisible()
  await likeSafari(page, fix)
  await page.locator('main').getByRole('button', { name: /Receive|New/ }).first().click()
  await expect(page.getByTestId('rcpt-customer')).toBeVisible()
  await expect(page.getByTestId('rcpt-customer')).toHaveCSS('appearance', fix ? 'none' : 'auto')
}

test('without the rules the fault shows as reported', async ({ page }) => {
  await page.setViewportSize({ width: 1240, height: 900 })
  await signIn(page, 'layla'); await openReceipt(page, false)
  // the box now grows with a long choice by itself, so what still shows without the rules is the squashed dropdown beside its neighbour
  const h = async (id: string) => (await page.getByTestId(id).boundingBox())!.height
  expect(await h('rcpt-amount') - await h('rcpt-bank')).toBeGreaterThan(9)
  await shot(page, '0-before')
})

for (const [name, width, height] of [['desktop', 1240, 900], ['phone', 390, 844]] as const) for (const look of ['daylight', 'classic', 'midnight'] as const)
  test(`receipt dropdown keeps its text · ${name} · ${look}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(page, 'layla')
    await choose(page, `look-${look}`)
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(look)
    await page.setViewportSize({ width, height })
    await openReceipt(page)
    await expect.poll(() => spills(page)).toEqual([])
    const sel = page.getByTestId('rcpt-customer'), bank = page.getByTestId('rcpt-bank'), amount = page.getByTestId('rcpt-amount')
    const h = async (l: typeof sel) => (await l.boundingBox())!.height
    expect(Math.abs(await h(bank) - await h(amount)), 'a dropdown is as high as the box beside it').toBeLessThan(name === 'phone' ? 8 : 9)
    await shot(page, `1-receipt-${name}-${look}`)
    // the first real customer, past the blank and the "+ New" line
    const some = await sel.locator('option').evaluateAll(os => os.map(o => o as HTMLOptionElement).find(o => o.value && !/^\s*\+/.test(o.text))!.value)
    await sel.selectOption(some)
    await expect(sel).toHaveValue(some)
    await expect.poll(() => spills(page)).toEqual([])
    await shot(page, `2-receipt-chosen-${name}-${look}`)
    await page.setViewportSize({ width: 1440, height: 900 }); await page.goto('/#/reports/home'); await page.reload(); await choose(page, 'display-reset')
  })

/* Every dropdown on the main lists and their entry forms, as each role: measured as Chrome shows it, then with the Safari rules on.
   Each must have its arrow, hold its text, and never be bigger than it is in Chrome (it may need a line less). */
const SCREENS = ['sales/enquiries', 'sales/quotations', 'sales/orders', 'sales/delivery-notes', 'sales/invoices', 'sales/returns', 'sales/price-lists', 'procurement/requests', 'procurement/rfqs', 'procurement/orders', 'procurement/receipts', 'procurement/returns', 'procurement/landed-costs', 'procurement/lcs', 'finance/bills', 'finance/receipts', 'finance/supplier-payments', 'finance/cheques', 'finance/journal', 'finance/recurring', 'finance/bank', 'finance/accounts', 'inventory/transfers', 'inventory/entries', 'inventory/count', 'inventory/items', 'masters/customers', 'masters/suppliers', 'crm/leads', 'hr/leave', 'hr/claims', 'reports/stock-valuation']
const sizes = (page: Page) => page.evaluate(() => [...document.querySelectorAll('select')].filter(e => e.offsetWidth > 1 && !e.multiple && getComputedStyle(e).opacity !== '0').map(e => {
  const b = e.getBoundingClientRect(), c = getComputedStyle(e)
  return { id: e.dataset.testid ?? e.getAttribute('aria-label') ?? e.closest('label')?.textContent?.slice(0, 20) ?? '?', w: b.width, h: b.height, arrow: c.appearance === 'none' && c.backgroundImage !== 'none', text: e.selectedOptions[0]?.text ?? '' }
}))
for (const who of ['layla', 'yousuf', 'aisha', 'arjun', 'mariam']) for (const [name, width, height] of [['desktop', 1240, 900], ['phone', 390, 844]] as const)
  test(`every dropdown in Safari · ${who} · ${name}`, async ({ page }) => {
    test.setTimeout(240_000)
    await signIn(page, who)
    await page.setViewportSize({ width, height })
    const bad: string[] = []; let seen = 0
    const look = async (where: string) => {
      await page.waitForTimeout(250)
      const before = await sizes(page)
      if (!before.length) return
      await likeSafari(page)
      await page.waitForTimeout(150)
      const after = await sizes(page)
      for (const t of await spills(page)) bad.push(`${where}: text outside its box: ${t}`)
      after.forEach((a, i) => {
        seen++
        const b = before[i]
        if (!a.arrow) bad.push(`${where}: ${a.id} has no arrow`)
        if (b && after.length === before.length && (a.h > b.h + 4 || Math.abs(a.w - b.w) > 12)) bad.push(`${where}: ${a.id} "${a.text}" ${Math.round(b.w)}x${Math.round(b.h)} became ${Math.round(a.w)}x${Math.round(a.h)}`)
      })
      await shot(page, `sweep-${who}-${name}-${where.replace(/\W+/g, '-')}`)
    }
    for (const s of SCREENS) {
      await page.goto(`/#/${s}`); await page.reload()
      await expect(page.locator('main')).toBeVisible()
      await look(s)
      const add = page.locator('main').getByRole('button', { name: /^(\+ ?)?(New|Add|Receive|Record|Pay|Request|Start)\b/ }).first()
      if (!await add.isVisible().catch(() => false) || !await add.isEnabled()) continue
      await page.reload(); await expect(add).toBeEnabled(); await add.evaluate(b => (b as HTMLElement).click())
      if (await page.locator('.drawer, .modal').first().waitFor({ timeout: 3000 }).then(() => true, () => false)) await look(`${s} new`)
    }
    console.log(`${who} ${name}: ${seen} dropdowns`)
    expect(seen).toBeGreaterThan(10)
    expect(bad).toEqual([])
  })
