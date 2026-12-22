import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

/*
 * Phones, 10 Dec: nothing is cut off at the right edge. The phone layout clips anything wider than the screen (so the
 * page never zooms out), which means a card or table that grew too wide was silently cut instead of making the page wider.
 * These checks measure every element: none may stick out past the screen unless it sits in a box that scrolls sideways
 * and itself fits. iPhone (375, 390, 430) and Android (360, 412) widths; screens, documents and the Statements screen.
 * Screenshots go to MOBILE_DIR when set.
 */
const PW = 'Profix-e2e-2026'
const DIR = process.env.MOBILE_DIR
const src = readFileSync(new URL('../src/lib/store.tsx', import.meta.url), 'utf8')
const body = src.slice(src.indexOf('export const MODULES'), src.indexOf('\n]', src.indexOf('export const MODULES')))
const ROUTES = body.split(/\n {2}\{ id: '/).slice(1).flatMap(p => {
  const mod = p.slice(0, p.indexOf("'"))
  return [...p.slice(p.indexOf('pages:')).matchAll(/\{ id: '([^']+)', label: '[^']+'/g)].map(m => `${mod}/${m[1]}`)
})

async function signIn(page: Page, who: string) {
  await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(PW)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const apiPost = async (page: Page, path: string, data: object) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), await r.text()).toBe(200); return r.json() as Promise<{ id: string }> }
// a saved invoice of its own, so the check does not depend on what other specs made (the sample company starts with none)
async function ensureInvoice(page: Page) {
  const q = await apiPost(page, '/quotations', { customerId: 'c1', branchId: 'BR-DXB', lines: [{ sku: 'LED-12', qty: 2 }] })
  const so = await apiPost(page, `/quotations/${q.id}/convert`, { wh: 'WH-DXB-MAIN' })
  await apiPost(page, `/sales-orders/${so.id}/confirm`, {})
  await apiPost(page, `/sales-orders/${so.id}/deliver`, {})
  await apiPost(page, `/sales-orders/${so.id}/invoice`, {})
  // and an expense bill, as finance books one
  await apiPost(page, '/purchase-bills', { supplierId: 's3', supplierInvoiceNo: `MC-${Date.now() % 1000000}`, branchId: 'BR-DXB', lines: [{ account: '6200', unitPrice: '100' }] })
  // the screens read the books at sign-in: load them again so the new invoice is on the list
  await page.reload(); await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const go = async (page: Page, route: string) => { await page.evaluate(h => { location.hash = h }, '#/' + route); await page.waitForTimeout(350) }

// what sticks out past the right (or left) edge of the screen, in the open panel or else the page
const cutOff = (page: Page) => page.evaluate(() => {
  const vw = document.documentElement.clientWidth
  const PAGE = 'main, .workspace, .drawer, .drawer-body, .drawer-wrap, .modal, .modal-body, .content'
  const panels = [...document.querySelectorAll('.drawer-wrap, .modal')].filter(e => e.getClientRects().length)
  const scope = panels.length ? [panels[panels.length - 1]] : [document.querySelector('.topbar'), document.querySelector('main')].filter(Boolean) as Element[]
  const fits = (el: Element) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (p.matches(PAGE)) return false
    const cs = getComputedStyle(p)
    if (/(auto|scroll)/.test(cs.overflowX) && (!/(auto|scroll)/.test(cs.overflowY) || p.tagName === 'TABLE' || p.querySelector(':scope > table') || p.scrollHeight <= p.clientHeight + 2)) {
      const r = p.getBoundingClientRect(); if (r.right <= vw + 1 && r.left >= -1) return true }
  } return false }
  const bad: string[] = []; const seen = new Set<Element>()
  for (const s of scope) for (const el of s.querySelectorAll('*')) {
    if (el.closest('svg')) continue
    const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2) continue
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden') continue
    if (cs.position === 'absolute' && (r.right <= 0 || r.left >= vw)) continue
    const over = Math.round(Math.max(r.right - vw, -r.left)); if (over <= 2 || fits(el)) continue
    let p = el.parentElement, inBad = false; for (; p; p = p.parentElement) if (seen.has(p)) { inBad = true; break }
    seen.add(el); if (!inBad) bad.push(`${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} "${((el as HTMLElement).innerText || '').trim().slice(0, 30)}" +${over}px`)
  }
  return bad
})

for (const [w, h] of [[360, 800], [375, 667], [390, 844], [412, 915], [430, 932]] as const) {
  test.describe(`phone ${w}x${h}`, () => {
    test.use({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true })

    test(`nothing is cut off at the edge of a ${w} wide phone: every screen as the Owner`, async ({ page }) => {
      test.setTimeout(300_000)
      await signIn(page, 'layla')
      const cut: string[] = []
      for (const r of ROUTES) { await go(page, r); const b = await cutOff(page); if (b.length) cut.push(`${r}: ${b.join(', ')}`) }
      expect(cut, 'screens with content past the edge').toEqual([])
    })

    test(`a saved invoice and bill, and the Statements screen, fit a ${w} wide phone`, async ({ page }) => {
      await signIn(page, 'layla')
      await ensureInvoice(page)
      for (const [route, name] of [['sales/invoices', 'invoice'], ['finance/bills', 'bill']] as const) {
        await go(page, route)
        await page.locator('main tbody tr.clickable').first().locator('td').first().click()
        const dr = page.locator('.drawer').last()
        await expect(dr).toBeVisible()
        expect(await cutOff(page), `${name} panel`).toEqual([])
        // the facts card and the step strip sit inside the panel
        const box = (await dr.locator('.kv').first().boundingBox())!
        expect(box.x + box.width).toBeLessThanOrEqual(w)
        if (DIR) await page.screenshot({ path: `${DIR}/mc-${name}-${w}.png` })
        await page.keyboard.press('Escape')
      }
      await go(page, 'finance/statements')
      await expect(page.getByTestId('soa-closing')).toBeVisible()
      expect(await cutOff(page), 'statements').toEqual([])
      const closing = (await page.getByTestId('soa-closing').boundingBox())!
      expect(closing.x + closing.width).toBeLessThanOrEqual(w)
      if (DIR) await page.screenshot({ path: `${DIR}/mc-statements-${w}.png` })
    })
  })
}

/* 22 Dec: Process Setup was 28 px too wide on a 360 phone. Every flow, side panel and popup of it, changing nothing. */
for (const w of [360, 375]) {
  test(`Process Setup fits a ${w} wide phone: each flow, side panel and popup`, async ({ page }) => {
    test.setTimeout(180_000)
    await page.setViewportSize({ width: w, height: 800 })
    await signIn(page, 'layla')
    const wide = (sel: string) => page.evaluate(sel => {
      const vw = document.documentElement.clientWidth, root = [...document.querySelectorAll(sel)].pop()
      if (!root) return [`${sel} is not open`]
      return [root, ...root.querySelectorAll('*')].filter(e => !e.closest('svg') && e.getBoundingClientRect().width > 2
        && (e.getBoundingClientRect().right > vw + 1 || e.getBoundingClientRect().left < -1 || (/auto|scroll/.test(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth + 1)))
        .map(e => `${e.tagName}.${e.className} ${((e as HTMLElement).innerText || '').slice(0, 30)}`)
    }, sel)
    const shot = async (name: string) => { if (DIR) await page.screenshot({ path: `${DIR}/ps-${name}-${w}.png` }) }
    const close = async () => { await page.getByTestId('ps-panel-close').click(); await expect(page.locator('.ps-panel')).toHaveCount(0) }
    const cancel = async () => { await page.locator('.modal').last().getByRole('button', { name: 'Cancel' }).click(); await expect(page.locator('.modal')).toHaveCount(0) }
    await go(page, 'settings/process')
    await expect(page.getByTestId('ps-steps')).toBeVisible()
    const flows = page.getByRole('tablist', { name: 'Flow' }).getByRole('tab')
    for (let i = 0; i < await flows.count(); i++) {
      await flows.nth(i).click()
      await expect(page.getByTestId('ps-steps')).toBeVisible()
      expect(await wide('[data-testid="process-setup"]'), await flows.nth(i).innerText()).toEqual([])
      if (DIR) await page.screenshot({ path: `${DIR}/ps-flow${i + 1}-${w}.png`, fullPage: true })
      const open = page.locator('[data-testid^="ps-open-"]')
      for (let k = 0; k < await open.count(); k++) {
        await open.nth(k).click()
        expect(await wide('.ps-panel'), `side panel ${k + 1}`).toEqual([])
        if (!k) await shot(`panel${i + 1}`)
        await close()
      }
    }
    await flows.first().click()
    await page.getByTestId('ps-open-sales_order').click()
    await page.locator('.ps-panel').getByRole('button', { name: /Add/ }).first().click()
    await page.getByTestId('ps-level-add').click()
    expect(await wide('.modal'), 'approval rule').toEqual([])
    await shot('rule')
    await cancel(); await close()
    await page.locator('[data-testid^="ps-notify-edit-"]').first().click()
    expect(await wide('.modal'), 'notification').toEqual([])
    await shot('notification')
    await cancel()
    await page.getByTestId('ps-scope').selectOption('+')
    expect(await wide('.modal'), 'new setup for a branch').toEqual([])
    await shot('branch')
    await cancel()
    await page.getByTestId('ps-versions').click()
    expect(await wide('.ps-panel'), 'versions').toEqual([])
    await close()
    await page.getByTestId('ps-test').click()
    await page.getByTestId('ps-t-run').click()
    await expect(page.getByTestId('ps-t-result')).toBeVisible()
    expect(await wide('.ps-panel'), 'test a document').toEqual([])
    await shot('test-a-document')
  })
}

test('desktop keeps the document panel side by side and the record count beside the arrows', async ({ page }) => {
  await signIn(page, 'layla')
  await ensureInvoice(page)
  await go(page, 'sales/invoices')
  await page.locator('main tbody tr.clickable').first().locator('td').first().click()
  await expect(page.getByTestId('doc-pos')).toBeVisible()
  const cols = await page.locator('.drawer-body.doc-grid').evaluate(e => getComputedStyle(e).gridTemplateColumns.split(' ').length)
  expect(cols).toBe(2)
})
