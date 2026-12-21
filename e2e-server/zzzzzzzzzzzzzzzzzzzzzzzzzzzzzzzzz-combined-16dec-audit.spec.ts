import { test, expect, type Page } from '@playwright/test'

/*
 * Combined check, 16 Dec: top bar fit (Client Demo removed, nothing covers the Edit menu button) and spell check in
 * description boxes, as every role at 390, 768, 1280, 1440 and 1470 wide. Screenshots go to SHOTS.
 */
const PW = 'Profix-e2e-2026'
const DIR = process.env.SHOTS
const roles = [['layla', 'owner'], ['arjun', 'finance'], ['aisha', 'sales'], ['yousuf', 'warehouse'], ['mariam', 'hr']] as const
const widths = [390, 768, 1280, 1440, 1470]
async function signIn(page: Page, who: string) {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
test.beforeEach(async ({ page }) => { page.on('pageerror', e => { throw e }) })

for (const [who, role] of roles) test(`top bar fits and has no Client Demo: ${role}`, async ({ page }) => {
  await signIn(page, who)
  for (const width of widths) {
    await page.setViewportSize({ width, height: 860 })
    await page.goto('/#/')
    await page.waitForTimeout(400)
    const r = await page.evaluate(() => {
      const head = document.querySelector('header.topbar') as HTMLElement | null
      const vis = (e: Element) => { const b = e.getBoundingClientRect(); const s = getComputedStyle(e); return b.width > 0 && b.height > 0 && s.visibility !== 'hidden' }
      const btns = [...document.querySelectorAll('header.topbar button, header.topbar a, nav.topnav button')].filter(b => vis(b) && !b.closest('.tn-menu, [role=dialog], .dropdown, .popover'))
      const rects = btns.map(b => ({ t: (b.getAttribute('data-testid') || b.getAttribute('aria-label') || b.textContent || '').trim().slice(0, 30), ...b.getBoundingClientRect().toJSON() }))
      const overlaps: string[] = []
      for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i]!, b = rects[j]!
        const x = Math.min(a.right, b.right) - Math.max(a.left, b.left), y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
        if (x > 1 && y > 1 && !btns[i]!.contains(btns[j]!) && !btns[j]!.contains(btns[i]!)) overlaps.push(`${a.t} / ${b.t}`)
      }
      const logo = document.querySelector('header.topbar .logo, nav.topnav .logo')
      return {
        demo: [...document.querySelectorAll('[data-testid="demo-guide"]')].filter(vis).length + [...document.querySelectorAll('header, nav')].filter(e => /Client Demo/i.test((e as HTMLElement).innerText)).length,
        overlaps, outside: rects.filter(b => b.left < -0.5 || b.right > innerWidth + 0.5).map(b => b.t),
        scrollX: document.documentElement.scrollWidth > innerWidth + 1,
        name: logo ? (logo as HTMLElement).innerText.replace(/\s+/g, '') : '',
        editMenu: !!document.querySelector('[data-testid="menu-edit"]'),
      }
    })
    if (DIR) await page.screenshot({ path: `${DIR}/tb-${role}-${width}.png` })
    console.log(`TOPBAR ${role} ${width} ${JSON.stringify(r)}`)
    expect(r.demo, `${role} ${width}: Client Demo gone`).toBe(0)
    expect(r.overlaps, `${role} ${width}: nothing covered`).toEqual([])
    expect(r.outside, `${role} ${width}: nothing off screen`).toEqual([])
    expect(r.scrollX, `${role} ${width}: no sideways scroll`).toBe(false)
  }
})

// Description boxes: spell check marked and a slip corrected, per role, at a phone and a laptop width
const descScreens: Record<string, [string, string, string][]> = {
  owner: [['/#/inventory/items', '^New item$', 'textarea']],
  finance: [['/#/finance/bills', '^New bill$', 'textarea']],
  sales: [['/#/crm/leads', '^New lead$', 'textarea']],
  warehouse: [['/#/inventory/transfers', '^New transfer$', 'textarea']],
  hr: [['/#/hr/leave', '^New leave request$', 'textarea']],
}
for (const [who, role] of roles) for (const width of [390, 1470]) test(`description box spell checked and corrected: ${role} ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 860 })
  await signIn(page, who)
  for (const [url, btn] of descScreens[role]!) {
    await page.goto(url)
    const b = page.getByRole('button', { name: new RegExp(btn, 'i') }).first()
    await b.click()
    const exp = page.getByRole('tab', { name: 'Expense (no PO)' })
    if (await exp.isVisible().catch(() => false)) await exp.click()
    const t = page.locator('.drawer [spellcheck="true"], main [spellcheck="true"]').locator('visible=true').first()
    await expect(t, `${role} ${url}: a spell checked box`).toBeVisible()
    await t.click(); await t.pressSequentially('teh goods were recieved ')
    await expect(t).toHaveValue(/The goods were received /i)
    if (DIR) await page.screenshot({ path: `${DIR}/sc-${role}-${width}.png` })
    const bad = await page.locator('input[spellcheck="true"]').evaluateAll(es => es.map(e => (e.closest('.field') as HTMLElement | null)?.dataset.label || e.getAttribute('data-testid') || '').filter(l => /code|trn|iban|phone|email|sku|barcode|search|ref|no\.?$/i.test(l)))
    expect(bad, `${role}: codes and references not spell checked`).toEqual([])
  }
})
