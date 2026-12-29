import { expect, type Browser, type Page } from '@playwright/test'

/* Acceptance walks (25 Dec): every step is taken on the screen, by the role that takes it, without the two test switches that
   submit drafts by themselves. The API is used only to set up masters and to read the result back. */
export const PW = 'Profix-e2e-2026'
export type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const SHOTS = process.env.ACC_SHOTS
export const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(350); await page.screenshot({ path: `${SHOTS}/${name}.png` }) } }
export const ready = async (page: Page) => expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
export const signIn = async (page: Page, who: string, pw = PW) => {
  await page.context().clearCookies()
  await page.goto('/')
  await page.evaluate(() => { localStorage.removeItem('profix.e2e.submitDrafts'); localStorage.removeItem('profix.e2e.openAfterSave') })
  await page.getByTestId('login-email').fill(who.includes('@') ? who : `${who}@marwacoast.example`)
  await page.getByTestId('login-password').fill(pw)
  await page.getByTestId('login-submit').click()
  await ready(page)
}
export const drawer = (page: Page) => page.locator('.drawer').last()
export const toast = (page: Page) => page.locator('.toast').last()
export const get = async (page: Page, path: string) => { const r = await page.request.get('/api' + path); expect(r.status(), `${path} ${(await r.text()).slice(0, 300)}`).toBe(200); return r.json() as Promise<Row> }
export const list = async (page: Page, path: string) => { const r = await get(page, path); return (Array.isArray(r) ? r : r.rows) as Row[] }
export const post = async (page: Page, path: string, data: object = {}) => { const r = await page.request.post('/api' + path, { data }); expect(r.status(), `${path} ${await r.text()}`).toBe(200); return r.json() as Promise<Row> }
export const uniq = () => `${Date.now() % 1000000}${Math.floor(Math.random() * 90 + 10)}`
export const today = () => new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)
export const onHand = async (page: Page, sku: string, wh: string) => Number((await list(page, '/stock')).find(r => r.sku === sku && r.wh === wh)?.onHand ?? 0)
export const go = async (page: Page, url: string) => {
  await page.goto(url); await page.reload(); await ready(page)
  const b = page.getByTestId('branch-select')
  if (await b.isVisible().catch(() => false)) {
    const v = await b.locator('option').evaluateAll(o => o.map(x => (x as HTMLOptionElement).value))
    const all = v.find(x => /^all$/i.test(x)) ?? v.find(x => /DXB/.test(x)) // someone of a few branches works in one at a time
    if (all) await b.selectOption(all)
  }
}
export const openRow = async (page: Page, url: string, no: string) => {
  await go(page, url)
  const all = page.getByRole('tab', { name: /^All/ }).first()
  if (await all.isVisible().catch(() => false)) await all.click()
  const f = page.getByPlaceholder(/Filter this list/).first()
  if (await f.isVisible().catch(() => false)) await f.fill(no)
  await page.getByRole('row', { name: new RegExp(no) }).first().locator('td').first().click()
  await expect(drawer(page)).toContainText(no)
}
export const kept = async (page: Page, name: string) => {
  await expect(toast(page)).toContainText(/saved as (a )?draft/)
  await expect(page.getByTestId('pdraft-view')).toBeVisible()
  for (const b of ['edit', 'delete', 'submit']) await expect(page.getByTestId(`pdraft-${b}`)).toHaveCount(1)
  await shot(page, `${name}-draft`)
}
export const submit = async (page: Page, name: string) => {
  await page.getByTestId('pdraft-submit').click()
  await expect(page.getByTestId('pdraft-view')).toHaveCount(0)
  const said = await toast(page).innerText()
  const no = / ((?:[A-Z]+-)+\d{4}-\d+)/.exec(said)?.[1]
  expect(no, said).toBeTruthy()
  await shot(page, `${name}-posted`)
  return no!
}
/** The balance of one ledger account today, debit less credit, from the trial balance. */
export const ledger = async (page: Page, account: string) => {
  const r = (await list(page, '/trial-balance')).find(x => x.code === account)
  return r ? Number(r.balanceDebit) - Number(r.balanceCredit) : 0
}
/** The Dubai storekeeper the walks sign in as: made by the first file that needs it, so each file can also run on its own fresh database. */
export const KEEPER = 'keeper.dxb@marwacoast.example', KPW = 'Karama-Lorry-2026'
export const makeKeeper = async (browser: Browser) => {
  const page = await browser.newPage(), start = 'Temp-pass-2026'
  await signIn(page, 'layla')
  const u = await page.request.post('/api/users', { data: { email: KEEPER, name: 'Dubai Storekeeper', roleId: 'warehouse', branches: ['BR-DXB'], password: start } })
  if (u.status() === 200) {
    await page.context().clearCookies()
    expect((await page.request.post('/api/auth/login', { data: { email: KEEPER, password: start } })).status()).toBe(200)
    expect((await page.request.post('/api/auth/change-password', { data: { current: start, next: KPW } })).status()).toBe(200)
  } else expect(u.status(), await u.text()).toBe(409)
  await page.close()
}

/* 29 Dec: a line shows its batches as one button; the boxes are in a panel it opens. */
const BATCH_BOX = /^(po|line|review-extra|review|grn-multi|count)-(batch|lotqty|mfg|exp-missing|exp|lot-add|lot-drop|lot-sum|lot)-(.+)$/
const inBatchPanel = (id: string) => { const m = id === `${id}`.replace(/-lot-(gap|open).*$/, '') ? BATCH_BOX.exec(id) : null; return m && !/^(gap|open-)/.test(m[3]!) ? { start: m[1]!, line: m[3]!.replace(/-eq$/, '') } : null }
/** Done on the batch panel, if one is open. */
export const batchesDone = async (page: Page) => { const b = page.getByTestId('batch-enter-done'); if (await b.isVisible()) { await b.click(); await expect(b).toHaveCount(0) } }
/** The batch panel of one line: opened with the line's button, unless it is open. Any box's test id will do. */
export const openBatches = async (page: Page, boxId: string) => {
  const m = inBatchPanel(boxId); if (!m) throw new Error(`${boxId} is not in a batch panel`)
  const short = m.line.replace(/-\d$/, ''), open = (l: string) => page.getByTestId(`${m.start}-lot-${l}`)
  if (await open(m.line).isVisible() || await open(short).isVisible()) return
  await batchesDone(page)
  const btn = page.getByTestId(`${m.start}-lot-open-${m.line}`).or(page.getByTestId(`${m.start}-lot-open-${short}`))
  await btn.click(); await expect(page.getByTestId('batch-enter')).toBeVisible()
}
/** A test id, used the way a person does: acting on a batch box opens its line's panel first, acting on anything else presses Done first. */
export const at = (page: Page, id: string) => {
  const l = page.getByTestId(id), box = inBatchPanel(id), own = /^batch-enter/.test(id)
  for (const k of ['click', 'fill', 'check', 'selectOption', 'boundingBox', 'evaluate', 'scrollIntoViewIfNeeded'] as const) {
    const was = (l[k] as (...a: unknown[]) => Promise<unknown>).bind(l)
    ;(l as unknown as Record<string, unknown>)[k] = async (...a: unknown[]) => { if (box) await openBatches(page, id); else if (!own && /^(click|fill|check|selectOption)$/.test(k)) await batchesDone(page); return was(...a) }
  }
  return l
}
/** The batches of a saved document's line that has several: its button lists them, with this test id on each. */
export const openBatchList = async (page: Page, id: string) => { await page.getByTestId(`${id}-open`).first().click(); await expect(page.getByTestId('batch-list')).toBeVisible() }
export const closeBatchList = async (page: Page) => { await page.getByTestId('batch-list-close').click(); await expect(page.getByTestId('batch-list')).toHaveCount(0) }
