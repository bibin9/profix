import { test, expect, type Page } from '@playwright/test'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { forgetBranches } from './branch-memory'
import { get, go, list, PW, shot, signIn, toast, type Row } from './acceptance-helpers'

/* 2 Jan 2027: Tally connected live. The file the screen gives is run as Windows would run it (its own command, in PowerShell:
   set PWSH to its path when it is not on the PATH), and it reads a stand-in for Tally on port 9000. Windows itself, its start-up
   folder and a real Tally are not part of this test. */
test.use({ actionTimeout: 10_000 }); test.describe.configure({ timeout: 180_000, mode: 'serial' }); test.beforeEach(() => forgetBranches())
const PWSH = process.env.PWSH || (existsSync('/opt/pwsh/pwsh') ? '/opt/pwsh/pwsh' : 'pwsh')
const PHONE = { width: 390, height: 844 }, DESK = { width: 1440, height: 900 }, CO = 'Sand & Sea Building Materials LLC', esc = (s: string) => s.replace(/&/g, '&amp;')
const box = mkdtempSync(join(tmpdir(), 'tally-live-')), cmd = join(box, 'PROfixs Tally Connector.cmd')
const env = { ...process.env, LOCALAPPDATA: box, PFX_SELF: cmd, NO_PROXY: 'localhost,127.0.0.1', no_proxy: 'localhost,127.0.0.1', DOTNET_SYSTEM_GLOBALIZATION_INVARIANT: '1' }
const day = (n: number) => new Date(Date.now() + 4 * 3600_000 + n * 86400_000).toISOString().slice(0, 10)

/* ---- the stand-in for Tally ---- */
let g = 0, mst = 1, vch = 1, tally: Server | undefined
const asked: string[] = []
const ledger = (name: string, parent: string, more = '') => `<TALLYMESSAGE><LEDGER NAME="${esc(name)}"><GUID>g-${++g}</GUID><PARENT>${parent}</PARENT><OPENINGBALANCE>-1500.00</OPENINGBALANCE>${more}</LEDGER></TALLYMESSAGE>`
const item = (name: string, unit = 'Nos') => `<TALLYMESSAGE><STOCKITEM NAME="${esc(name)}"><GUID>i-${++g}</GUID><PARENT>Primary</PARENT><BASEUNITS>${unit}</BASEUNITS><OPENINGBALANCE> 40 ${unit}</OPENINGBALANCE><OPENINGVALUE>-800.00</OPENINGVALUE></STOCKITEM></TALLYMESSAGE>`
const sale = (no: string, date: string, party: string, it: string, qty: number, rate: number, unit = 'Nos') => ({ date, x: `<TALLYMESSAGE><VOUCHER VCHTYPE="Sales"><DATE>${date.replace(/-/g, '')}</DATE><VOUCHERTYPENAME>Sales</VOUCHERTYPENAME><VOUCHERNUMBER>${no}</VOUCHERNUMBER><PARTYLEDGERNAME>${esc(party)}</PARTYLEDGERNAME><ALLINVENTORYENTRIES.LIST><STOCKITEMNAME>${esc(it)}</STOCKITEMNAME><RATE>${rate.toFixed(2)}/${unit}</RATE><AMOUNT>${(qty * rate).toFixed(2)}</AMOUNT><ACTUALQTY> ${qty} ${unit}</ACTUALQTY><BILLEDQTY> ${qty} ${unit}</BILLEDQTY></ALLINVENTORYENTRIES.LIST></VOUCHER></TALLYMESSAGE>` })
const masters = [
  ledger('Coral Bay Contracting LLC', 'Sundry Debtors', '<LEDVATREGDETAILS.LIST><VATREGNUMBER>100456789000003</VATREGNUMBER></LEDVATREGDETAILS.LIST>'), ledger('Pearl & Palm Trading', 'Sundry Debtors'), ledger('Ajman Site Supplies', 'Sundry Debtors'),
  ledger('Ras Cement Factory', 'Sundry Creditors'), ledger('Site Van Running', 'Indirect Expenses'),
  item('Tile Adhesive 20kg Grey'), item('Marble Skirting', 'Sq.Ft'), item('Brass Tap 1/2 inch'),
]
const sales = [sale('SI-101', `${Number(day(0).slice(0, 4)) - 1}-02-10`, 'Coral Bay Contracting LLC', 'Brass Tap 1/2 inch', 12, 34.5), sale('SI-377', day(-20), 'Pearl & Palm Trading', 'Marble Skirting', 10.25, 18, 'Sq.Ft'), sale('SI-402', day(-3), 'Coral Bay Contracting LLC', 'Brass Tap 1/2 inch', 30, 33)]
const wrap = (x: string) => `<ENVELOPE><HEADER/><BODY><IMPORTDATA><REQUESTDESC><STATICVARIABLES><SVCURRENTCOMPANY>${esc(CO)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC><REQUESTDATA>${x}</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`
const openTally = () => new Promise<void>(ok => {
  tally = createServer((req, res) => {
    const b: Buffer[] = []; req.on('data', d => b.push(d)).on('end', () => {
      const q = Buffer.concat(b).toString('utf8'); asked.push(q)
      let a = ''
      if (q.includes('PROfixs Companies')) a = `<ENVELOPE><BODY><DATA><COLLECTION>${[CO, 'Old Books 2019'].map(c => `<COMPANY NAME="${esc(c)}"><ALTMSTID TYPE="Number"> ${mst}</ALTMSTID><ALTVCHID TYPE="Number"> ${vch}</ALTVCHID></COMPANY>`).join('')}</COLLECTION></DATA></BODY></ENVELOPE>`
      else if (q.includes('List of Accounts')) a = wrap(`<TALLYMESSAGE><UNIT NAME="Nos"><ISSIMPLEUNIT>Yes</ISSIMPLEUNIT></UNIT></TALLYMESSAGE><TALLYMESSAGE><UNIT NAME="Sq.Ft"><ISSIMPLEUNIT>Yes</ISSIMPLEUNIT><DECIMALPLACES>2</DECIMALPLACES></UNIT></TALLYMESSAGE>${masters.join('')}`)
      else { const d = (t: string) => new RegExp(`<${t}[^>]*>(\\d{8})<`).exec(q)![1]!; a = wrap(sales.filter(s => s.date.replace(/-/g, '') >= d('SVFROMDATE') && s.date.replace(/-/g, '') <= d('SVTODATE')).map(s => s.x).join('')) }
      res.setHeader('content-type', 'text/xml'); res.end(Buffer.from('\ufeff' + a, 'utf16le')) // as Tally often answers
    })
  }).listen(9000, '127.0.0.1', () => ok())
})
const closeTally = () => new Promise<void>(ok => { if (!tally) return ok(); tally.close(() => ok()); tally.closeAllConnections(); tally = undefined })

/* ---- the PC ---- */
let pc: ChildProcess | undefined
/** What double-clicking the file does: its own command, in PowerShell. */
const doubleClick = () => { const c = /-Command "([\s\S]*?)"\r\n/.exec(readFileSync(cmd, 'utf8'))![1]!; const r = spawnSync(PWSH, ['-NoProfile', '-Command', c], { env, encoding: 'utf8' }); expect(r.error, 'PowerShell is needed: set PWSH').toBeUndefined(); return r }
const connectorDir = () => { const d = join(box, 'PROfixs Tally Connector'); return join(d, readdirSync(d)[0]!) }
const startPc = () => { pc = spawn(PWSH, ['-NoProfile', '-File', join(connectorDir(), 'connector.ps1')], { env, stdio: 'ignore' }) }
const stopPc = () => { pc?.kill('SIGKILL'); pc = undefined }
test.afterAll(async () => { stopPc(); await closeTally(); rmSync(box, { recursive: true, force: true }) })

const noSpill = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'nothing wider than the screen').toBeLessThanOrEqual(1)
const both = async (page: Page, name: string) => { await noSpill(page); await shot(page, name); await page.setViewportSize(PHONE); await noSpill(page); await page.getByTestId('tlive').evaluate(el => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 210)); await shot(page, `${name}-phone`); await page.setViewportSize(DESK) }
const open = async (page: Page, who = 'layla') => { await signIn(page, who); await go(page, '/#/settings/import'); await page.getByTestId('imp-src-live').click() }
const step = (page: Page) => page.getByTestId('tlive').getByRole('listitem').and(page.locator('[aria-current="step"]'))
const link = async (page: Page) => get(page, '/tally-link')
const tb = async (page: Page) => (await get(page, '/trial-balance')).rows.reduce((s: number, r: Row) => s + Number(r.debit), 0)
const has = async (page: Page, kind: string, q: string) => (await list(page, `/${kind}?q=${encodeURIComponent(q)}`)).length
let before = 0

test('1. install: the file is downloaded and run on the Tally PC, and the page goes on by itself', async ({ page }) => {
  // the address the website opens: sign in, and the download is there
  await page.goto('/#/settings/tally-connector'); await page.getByTestId('login-email').fill('layla@marwacoast.example'); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('tlive-download')).toBeVisible({ timeout: 20_000 }); await expect(page).toHaveURL(/#\/settings\/import$/)
  await open(page); before = await tb(page)
  await expect(page.getByTestId('tlive-how')).toContainText('9000'); await expect(step(page)).toContainText('Install')
  for (const id of ['tlive-start', 'tlive-read', 'tlive-sync', 'tlive-disconnect']) await expect(page.getByTestId(id)).toHaveCount(0)
  await both(page, '01-install')
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByTestId('tlive-download').click()])
  expect(d.suggestedFilename()).toBe('PROfixs Tally Connector.cmd'); await d.saveAs(cmd)
  await expect(page.getByTestId('tlive-waiting')).toBeVisible(); await shot(page, '02-waiting')
  const r = doubleClick()
  expect(r.stdout, r.stderr).toContain('Done. This PC is connected to')
  writeFileSync(join(process.env.ACC_SHOTS || box, 'window.txt'), r.stdout)
  // the same file a second time
  expect(doubleClick().stdout).toContain('already used or is older than 24 hours')
})

test('2. choose: Tally closed first, then open with two companies; the connector only reads', async ({ page }) => {
  startPc()
  await open(page)
  await expect(page.getByTestId('tlive-state')).toContainText('Tally is closed', { timeout: 20_000 }); await expect(page.getByTestId('tlive-fix')).toContainText('9000')
  await expect(page.getByTestId('tlive-read')).toHaveCount(0); await both(page, '03-tally-closed')
  await openTally()
  await expect(page.getByTestId('tlive-company')).toBeVisible({ timeout: 20_000 }); await expect(page.getByTestId('tlive-read')).toBeDisabled()
  await expect(page.getByTestId('tlive-state')).toContainText('Connected')
  await page.getByTestId('tlive-company').selectOption(CO); await both(page, '04-choose')
  await page.getByTestId('tlive-read').click()
  await expect(page.getByTestId('tlive-preview')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('tlive-n-customers')).toContainText('3'); await expect(page.getByTestId('tlive-n-items')).toContainText('3')
  await expect(step(page)).toContainText('Check'); await both(page, '05-check')
  // the wrong company: chosen again without a new connector
  await page.getByTestId('tlive-other').click(); await expect(page.getByTestId('tlive-company')).toHaveValue(CO); await page.getByTestId('tlive-read').click(); await expect(page.getByTestId('tlive-preview')).toBeVisible()
  expect(await has(page, 'customers', 'Coral Bay'), 'nothing is added before Start').toBe(0)
})

test('3. live: everything comes in once, no balance or stock moves, and a new customer follows by itself', async ({ page }) => {
  await open(page); await page.getByTestId('tlive-start').click()
  await expect(page.getByTestId('tlive-facts')).toBeVisible(); await expect(page.getByTestId('tlive-start')).toHaveCount(0)
  await expect.poll(async () => !!(await link(page)).salesAt, { timeout: 90_000 }).toBe(true)
  await expect(page.getByTestId('tlive-log')).toContainText('Customers: 3 added', { timeout: 10_000 }); await both(page, '06-live')
  expect(await has(page, 'customers', 'Coral Bay')).toBe(1); expect(await has(page, 'suppliers', 'Ras Cement')).toBe(1); expect(await has(page, 'items', 'Marble Skirting')).toBe(1)
  expect(await tb(page), 'nothing is posted').toBe(before)
  // the day after: a new customer and an invoice in Tally, and Sync now
  masters.push(ledger('New Horizon Fitout', 'Sundry Debtors')); sales.push(sale('SI-403', day(0), 'New Horizon Fitout', 'Brass Tap 1/2 inch', 5, 36)); mst++; vch++
  await page.getByTestId('tlive-sync').click(); await expect(page.getByTestId('tlive-sync')).toBeDisabled()
  await expect(page.getByTestId('tlive-log')).toContainText('Customers: 1 added', { timeout: 60_000 })
  await expect(page.getByTestId('tlive-sync')).toBeEnabled({ timeout: 60_000 })
  expect(await has(page, 'customers', 'New Horizon')).toBe(1); expect(await has(page, 'customers', 'Coral Bay')).toBe(1)
  await page.getByTestId('tlive-log').locator('summary').first().click(); await shot(page, '07-synced')
  // it is used like any other customer
  await go(page, '/#/crm/customers'); await page.getByPlaceholder(/search/i).first().fill('Horizon'); await expect(page.getByText('New Horizon Fitout').first()).toBeVisible(); await shot(page, '08-customer')
})

test('4. settings, pause, resume, and what the page says when Tally closes', async ({ page }) => {
  await open(page)
  await page.getByTestId('tlive-edit').click(); await expect(page.getByTestId('tlive-edit')).toHaveCount(0)
  await page.getByTestId('tlive-every').selectOption('60'); await both(page, '09-settings'); await page.getByTestId('tlive-save').click()
  await expect(page.getByTestId('tlive-facts')).toContainText('Every hour'); await expect(page.getByTestId('tlive-save')).toHaveCount(0)
  await page.getByTestId('tlive-pause').click(); await expect(page.getByTestId('tlive-state')).toContainText('Paused')
  for (const id of ['tlive-sync', 'tlive-pause']) await expect(page.getByTestId(id)).toHaveCount(0)
  await both(page, '10-paused')
  await page.getByTestId('tlive-resume').click(); await expect(page.getByTestId('tlive-resume')).toHaveCount(0); await expect(page.getByTestId('tlive-state')).toContainText('Connected')
  await closeTally(); await expect(page.getByTestId('tlive-state')).toContainText('Tally is closed', { timeout: 60_000 }); await expect(page.getByTestId('tlive-sync')).toBeDisabled()
  await openTally(); await expect(page.getByTestId('tlive-state')).toContainText('Connected', { timeout: 60_000 })
  expect(asked.every(q => /<TALLYREQUEST>Export( Data)?<\/TALLYREQUEST>/.test(q) && !/Import/i.test(q)), 'Tally is only read').toBe(true)
})

test('5. other roles: no Data Import, or no live link', async ({ page }) => {
  for (const who of ['arjun', 'aisha', 'yousuf', 'mariam']) {
    await signIn(page, who); await page.goto('/#/settings/import'); await page.waitForTimeout(600)
    if (await page.getByTestId('imp-src-live').count()) { await page.getByTestId('imp-src-live').click(); await expect(page.getByTestId('tlive-not-allowed')).toBeVisible() }
    await expect(page.getByTestId('tlive-disconnect')).toHaveCount(0); await shot(page, `11-${who}`)
    expect((await page.request.get('/api/tally-link')).status(), who).toBe(403)
  }
})

test('6. Arabic, on desktop and phone', async ({ page }) => {
  await open(page); await page.evaluate(() => { const v = JSON.parse(localStorage.getItem('qanat.prefs') || '{}'); v.lang = 'ar'; localStorage.setItem('qanat.prefs', JSON.stringify(v)) }); await page.reload(); await page.getByTestId('imp-src-live').click()
  await expect(page.getByTestId('tlive-facts')).toBeVisible(); await both(page, '12-arabic')
})

test('7. disconnect: asked first, the connector removes itself, what came in stays', async ({ page }) => {
  await open(page); await page.getByTestId('tlive-disconnect').click(); await expect(page.getByTestId('tlive-ask')).toBeVisible(); await both(page, '13-disconnect')
  await page.getByTestId('tlive-ask-yes').click(); await expect(toast(page)).toContainText('disconnected'); await expect(page.getByTestId('tlive-download')).toBeVisible()
  await expect.poll(() => existsSync(join(connectorDir(), 'settings.json')), { timeout: 60_000 }).toBe(false)
  await expect.poll(() => pc?.exitCode, { timeout: 15_000 }).toBe(0)
  expect(await has(page, 'customers', 'New Horizon')).toBe(1)
})
