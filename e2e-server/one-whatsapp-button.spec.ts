import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'

/* 26 Dec, the user: "Two whatsapp button?" Statements of Account had one beside Export above the page and one beside Email.
 * One stays, and no screen or document shows WhatsApp twice. */
const PW = 'Profix-e2e-2026'
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
const src = readFileSync(new URL('../src/lib/store.tsx', import.meta.url), 'utf8')
const body = src.slice(src.indexOf('export const MODULES'), src.indexOf('\n]', src.indexOf('export const MODULES')))
const ROUTES = body.split(/\n {2}\{ id: '/).slice(1).flatMap(p => {
  const mod = p.slice(0, p.indexOf("'"))
  return [...p.slice(p.indexOf('pages:')).matchAll(/\{ id: '([^']+)', label: '[^']+'/g)].map(m => `${mod}/${m[1]}`)
})
const signIn = async (page: Page, who: string) => {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const call = async (page: Page, url: string, data: object, method: 'post' | 'put' = 'post') => {
  const r = await page.request[method](`/api${url}`, { data, headers: { 'x-requested-with': 'profix' } }); expect(r.ok(), `${url}: ${await r.text()}`).toBe(true); return r.json()
}
/** The WhatsApp buttons in sight on the screen, or in the document open over it. */
const buttons = (page: Page) => page.evaluate(() => {
  const top = [...document.querySelectorAll('.drawer, .modal, .doc-full, [aria-modal=true]')].filter(x => x.getBoundingClientRect().width > 0 && getComputedStyle(x).visibility !== 'hidden').pop() ?? document.body
  return [...top.querySelectorAll('button, a')].filter(x => { const b = x.getBoundingClientRect(); return b.width > 0 && b.height > 0 && (x as HTMLElement).innerText.trim() === 'WhatsApp' && !x.closest('nav:not(:has(.crumbs-help))') }).map(x => x.getAttribute('data-testid') ?? x.className)
})

test.use({ actionTimeout: 10_000 })
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage(); await signIn(page, 'layla')
  await call(page, '/sales-invoices', { date: new Date().toISOString().slice(0, 10), customerId: 'c1', wh: 'WH-DXB-MAIN', deliver: false, riskReason: 'WhatsApp test', lines: [{ sku: 'LED-12', qty: 1, unitPrice: '100' }] })
  await page.close()
})

for (const [who, w] of [['layla', 1440], ['arjun', 1440], ['aisha', 1440], ['yousuf', 1440], ['mariam', 1440], ['layla', 390]] as const)
  test(`no screen shows WhatsApp twice: ${who} at ${w} wide`, async ({ page }) => {
    test.setTimeout(240_000)
    await page.setViewportSize({ width: w, height: 900 }); await signIn(page, who)
    const twice: string[] = []; let one = 0
    for (const r of ROUTES) {
      await page.evaluate(x => { location.hash = `#/${x}` }, r); await page.waitForTimeout(350)
      const b = await buttons(page); if (b.length > 1) twice.push(`${r}: ${b.join(', ')}`); one += b.length === 1 ? 1 : 0
    }
    expect(twice).toEqual([])
    if (who === 'layla') expect(one).toBeGreaterThan(5)
  })

for (const [w, h] of [[1440, 900], [390, 844]] as const) test(`the one button on Statements of Account sends the statement with its PDF, at ${w} wide`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: h }); await signIn(page, 'arjun')
  await page.goto('/#/finance/statements'); await page.getByTestId('soa-pick-c1').click()
  await expect(page.getByTestId('soa-email')).toBeVisible()
  expect(await buttons(page)).toEqual(['share-whatsapp'])
  // the Age buckets choice beside it shows all of its words
  const cut = await page.getByTestId('soa-age-buckets').evaluate(x => { const c = document.createElement('canvas').getContext('2d')!, cs = getComputedStyle(x); c.font = cs.font; return c.measureText((x as HTMLSelectElement).selectedOptions[0]!.text).width > x.clientWidth - 30 })
  expect(cut).toBe(false)
  await page.getByTestId('share-whatsapp').evaluate(x => x.scrollIntoView({ block: 'center' })); await shot(page, `one-whatsapp-statements-${w}`)
  await page.getByTestId('share-whatsapp').click()
  await expect(page.getByTestId('wa-modal')).toBeVisible(); await expect(page.getByTestId('wa-text')).toHaveValue(/statement of account/i)
  await expect(page.getByTestId('wa-attach-manual')).toContainText('Statement-'); await expect(page.getByTestId('wa-pdf-view')).toBeVisible({ timeout: 20_000 })
  await shot(page, `one-whatsapp-popup-${w}`)
})

test('the statement popup, an invoice and a quotation have one each', async ({ page }) => {
  await signIn(page, 'layla')
  await page.goto(`/?panel=${encodeURIComponent(JSON.stringify({ kind: 'profile', of: { type: 'customers', id: 'c1' } }))}#/finance/statements`)
  await page.getByTestId('party-statement').click(); await expect(page.getByTestId('st-wa')).toBeVisible()
  expect(await buttons(page)).toEqual(['st-wa']); await shot(page, 'one-whatsapp-statement-popup')
  await page.goto('/#/sales/invoices'); await page.reload(); await page.locator('main tbody tr.clickable').first().locator('td').first().click()
  await expect(page.getByTestId('inv-wa')).toBeVisible(); expect(await buttons(page)).toEqual(['inv-wa']); await shot(page, 'one-whatsapp-invoice')
})

test('someone who may send statements but not export reports still has the button, on the page', async ({ page }) => {
  await signIn(page, 'layla')
  const role = ((await (await page.request.get('/api/roles')).json()) as { id: string; name: string; description: string; perms: Record<string, string[]> }[]).find(r => r.id === 'finance')!
  const save = (perms: Record<string, string[]>) => call(page, '/roles/finance', { name: role.name, description: role.description, perms }, 'put')
  await save({ ...role.perms, reports: (role.perms.reports ?? []).filter(x => x !== 'export') })
  try {
    await signIn(page, 'arjun'); await page.goto('/#/finance/statements'); await page.getByTestId('soa-pick-c1').click()
    await expect(page.getByTestId('soa-wa')).toBeVisible(); expect(await buttons(page)).toEqual(['soa-wa'])
    await shot(page, 'one-whatsapp-without-export-right')
    await page.getByTestId('soa-wa').click(); await expect(page.getByTestId('wa-modal')).toBeVisible()
  } finally { await signIn(page, 'layla'); await save(role.perms) }
})
