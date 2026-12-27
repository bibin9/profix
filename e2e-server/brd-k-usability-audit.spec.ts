import { test, expect, type Page } from '@playwright/test'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'

/* BRD v1.2 BR-32 (usability): every screen and its "New" form, opened as every starting role, checked for
 * - controls with no name a screen reader can say (no label, aria-label or title),
 * - required fields whose control does not say it is required (the * is drawn, but aria-required is missing),
 * - icon-only buttons with no name,
 * - a positive tabindex (it breaks the Tab order),
 * - the page wider than a phone (390 px), for the Owner.
 * Results go to BRD_K_OUT (JSON) with a screenshot of each screen that has a finding. The test fails on any finding. */
const PW = 'Profix-e2e-2026'
const OUT = process.env.BRD_K_OUT ?? 'test-results/brd-k'
mkdirSync(`${OUT}/shots`, { recursive: true })
type Who = 'layla' | 'arjun' | 'aisha' | 'yousuf' | 'mariam'
const ROLE: Record<Who, string> = { layla: 'Owner', arjun: 'Finance', aisha: 'Sales', yousuf: 'Warehouse', mariam: 'HR' }

/** Module and page ids, read from the menu definition so a new screen is audited without being listed here. */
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

/** Open a screen by its address; false when this role gets no screen there (no heading of its own). The screens poll for
 *  notifications, so the network never goes quiet: wait for the heading and for loading to finish instead. */
async function open(page: Page, s: string) {
  await page.goto(`/#/${s}`)
  const h = page.locator('main h1').first()
  // a screen closed to the role says so in place of a heading: seen at once, not after a wait on each of HR's 100 and more
  const shut = page.locator('main .page-anim > .empty').first()
  if (!(await h.or(shut).first().waitFor({ timeout: 4000 }).then(() => true, () => false)) || !(await h.isVisible())) return false
  await expect(page.getByText('Loading…')).toHaveCount(0, { timeout: 10_000 }).catch(() => {})
  await page.waitForTimeout(250)
  return true
}

/** Run in the page: what a keyboard or screen reader user would trip on, in the given root. */
async function audit(page: Page, rootSel: string) {
  return page.evaluate(sel => {
    const root = (Array.from(document.querySelectorAll<HTMLElement>(sel)).at(-1)) ?? document.body
    const visible = (el: Element) => { const r = (el as HTMLElement).getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' }
    const nameOf = (el: HTMLElement) => {
      const lb = el.getAttribute('aria-labelledby')
      const byId = lb ? lb.split(/\s+/).map(i => document.getElementById(i)?.textContent ?? '').join(' ') : ''
      const forL = el.id ? Array.from(document.querySelectorAll(`label[for="${CSS.escape(el.id)}"]`)).map(l => l.textContent).join(' ') : ''
      const wrap = el.closest('label')?.textContent ?? ''
      return (el.getAttribute('aria-label') || byId || forL || wrap || el.getAttribute('title') || el.getAttribute('placeholder') || '').trim()
    }
    const what = (el: HTMLElement) => `${el.tagName.toLowerCase()}${el.getAttribute('type') ? `[${el.getAttribute('type')}]` : ''}${el.dataset.testid ? `#${el.dataset.testid}` : el.getAttribute('name') ? `@${el.getAttribute('name')}` : ''}`
    const unnamed: string[] = []; const reqNotSaid: string[] = []; const iconButtons: string[] = []; const tabindex: string[] = []
    for (const el of Array.from(root.querySelectorAll<HTMLElement>('input, select, textarea'))) {
      if (!visible(el) || (el as HTMLInputElement).type === 'hidden') continue
      if (!nameOf(el)) unnamed.push(what(el))
    }
    for (const f of Array.from(root.querySelectorAll<HTMLElement>('label.field-required'))) {
      const c = f.querySelector<HTMLElement>('input, select, textarea')
      if (!c || !visible(f)) continue
      if (!c.hasAttribute('required') && c.getAttribute('aria-required') !== 'true') reqNotSaid.push(`${(f.dataset.label ?? '').trim()} (${what(c)})`)
    }
    for (const b of Array.from(root.querySelectorAll<HTMLElement>('button, [role="button"], a[href]'))) {
      if (!visible(b)) continue
      const txt = (b.textContent ?? '').replace(/\s+/g, '').trim()
      if (!txt && !b.getAttribute('aria-label') && !b.getAttribute('title') && !b.getAttribute('aria-labelledby')) iconButtons.push(b.outerHTML.slice(0, 120))
    }
    for (const el of Array.from(root.querySelectorAll<HTMLElement>('[tabindex]'))) if (Number(el.getAttribute('tabindex')) > 0) tabindex.push(what(el))
    return { unnamed, reqNotSaid, iconButtons, tabindex }
  }, rootSel)
}

type Finding = { role: string; screen: string; where: 'screen' | 'new form'; kind: string; items: string[] }
const findings: Finding[] = []
let opened = 0, forms = 0
const record = async (page: Page, role: string, screen: string, where: Finding['where'], r: Awaited<ReturnType<typeof audit>>) => {
  let any = false
  for (const [kind, items] of Object.entries(r)) if (items.length) { any = true; findings.push({ role, screen, where, kind, items: [...new Set(items)] }) }
  if (any) await page.screenshot({ path: `${OUT}/shots/${role}-${screen.replace('/', '-')}${where === 'new form' ? '-new' : ''}.png` }).catch(() => {})
}

for (const who of Object.keys(ROLE) as Who[]) {
  test(`BR-32 audit: every screen and New form as ${ROLE[who]}`, async ({ page }) => {
    test.setTimeout(30 * 60_000)
    opened = 0; forms = 0
    await signIn(page, who)
    for (const s of screens()) {
      if (!(await open(page, s))) continue
      opened++
      if (process.env.BRD_K_LOG) console.log(ROLE[who], s)
      await record(page, ROLE[who], s, 'screen', await audit(page, 'main'))
      const nb = page.locator('main button:visible').filter({ hasText: /^\s*(\+\s*)?New\b/ }).first()
      if (await nb.isVisible().catch(() => false)) {
        await nb.click({ timeout: 5000 }).catch(() => {}) // a button gone since is not waited for until the test runs out of time (HR, 24 Dec run)
        const dr = page.locator('.drawer, [role="dialog"]').last()
        if (await dr.isVisible({ timeout: 3000 }).catch(() => false)) {
          forms++
          await page.waitForTimeout(300)
          await record(page, ROLE[who], s, 'new form', await audit(page, '.drawer, [role="dialog"]'))
        }
        await page.keyboard.press('Escape'); await page.waitForTimeout(150)
        const discard = page.getByRole('button', { name: /^(Discard|Leave without saving|Close without saving)/ })
        if (await discard.isVisible().catch(() => false)) await discard.click()
      }
    }
    writeFileSync(`${OUT}/usability-${who}.json`, JSON.stringify({ role: ROLE[who], opened, forms, findings: findings.filter(f => f.role === ROLE[who]) }, null, 1))
    expect(findings.filter(f => f.role === ROLE[who]), `${opened} screens and ${forms} New forms audited`).toEqual([])
  })
}

test('BR-32 audit: no screen is wider than a phone (390 px), as the Owner', async ({ page }) => {
  test.setTimeout(30 * 60_000)
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, 'layla')
  const wide: string[] = []
  for (const s of screens()) {
    if (!(await open(page, s))) continue
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    if (over > 2) { wide.push(`${s}: ${over}px`); await page.screenshot({ path: `${OUT}/shots/phone-${s.replace('/', '-')}.png` }) }
  }
  writeFileSync(`${OUT}/usability-phone.json`, JSON.stringify(wide, null, 1))
  expect(wide).toEqual([])
})
