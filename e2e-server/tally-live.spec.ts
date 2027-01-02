import { test, expect, type Page } from '@playwright/test'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { forgetBranches } from './branch-memory'
import { get, go, list, PW, shot, signIn, toast, type Row } from './acceptance-helpers'
import { tallyLive } from '../server/tests/fixtures/tallyLive'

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
const ledger = (name: string, parent: string, more = '', balance = '') => `<TALLYMESSAGE><LEDGER NAME="${esc(name)}"><GUID>g-${++g}</GUID><PARENT>${parent}</PARENT><OPENINGBALANCE>${balance}</OPENINGBALANCE>${more}</LEDGER></TALLYMESSAGE>`
const bill = (no: string, date: string, amount: string, days = '') => `<BILLALLOCATIONS.LIST><NAME>${no}</NAME><BILLDATE>${date.replace(/-/g, '')}</BILLDATE><BILLCREDITPERIOD>${days}</BILLCREDITPERIOD><OPENINGBALANCE>${amount}</OPENINGBALANCE></BILLALLOCATIONS.LIST>`
const lot = (godown: string, batch: string, qty: string, value: string, expiry = '') => `<BATCHALLOCATIONS.LIST><GODOWNNAME>${godown}</GODOWNNAME><BATCHNAME>${batch}</BATCHNAME><OPENINGBALANCE> ${qty}</OPENINGBALANCE><OPENINGVALUE>-${value}</OPENINGVALUE><EXPIRYPERIOD>${expiry}</EXPIRYPERIOD></BATCHALLOCATIONS.LIST>`
const item = (name: string, unit = 'Nos', lots = '', batchwise = '') => `<TALLYMESSAGE><STOCKITEM NAME="${esc(name)}"><GUID>i-${++g}</GUID><PARENT>Primary</PARENT><BASEUNITS>${unit}</BASEUNITS>${batchwise && '<ISBATCHWISEON>Yes</ISBATCHWISEON>'}${lots}</STOCKITEM></TALLYMESSAGE>`
const sale = (no: string, date: string, party: string, it: string, qty: number, rate: number, unit = 'Nos') => ({ date, x: `<TALLYMESSAGE><VOUCHER VCHTYPE="Sales"><DATE>${date.replace(/-/g, '')}</DATE><VOUCHERTYPENAME>Sales</VOUCHERTYPENAME><VOUCHERNUMBER>${no}</VOUCHERNUMBER><PARTYLEDGERNAME>${esc(party)}</PARTYLEDGERNAME><ALLINVENTORYENTRIES.LIST><STOCKITEMNAME>${esc(it)}</STOCKITEMNAME><RATE>${rate.toFixed(2)}/${unit}</RATE><AMOUNT>${(qty * rate).toFixed(2)}</AMOUNT><ACTUALQTY> ${qty} ${unit}</ACTUALQTY><BILLEDQTY> ${qty} ${unit}</BILLEDQTY></ALLINVENTORYENTRIES.LIST></VOUCHER></TALLYMESSAGE>` })
const TRN = '<LEDVATREGDETAILS.LIST><VATREGNUMBER>100456789000003</VATREGNUMBER></LEDVATREGDETAILS.LIST>'
// what the company holds on the day before the start date: debits are negative in Tally, and they come to 40,277.00 on both sides
const masters = [
  ledger('Coral Bay Contracting LLC', 'Sundry Debtors', TRN + bill('INV-88', day(-50), '-9500.00', '30 Days') + bill('INV-91', day(-12), '-4000.00'), '-12500.00'), // 1,000 paid on account
  ledger('Pearl & Palm Trading', 'Sundry Debtors', bill('EXP-5', day(-30), '-$1000.00 @ AED 3.6725/$ = -AED 3672.50'), '-$1000.00 @ AED 3.6725/$ = -AED 3672.50'), ledger('Ajman Site Supplies', 'Sundry Debtors'),
  ledger('Ras Cement Factory', 'Sundry Creditors', bill('RC-7', day(-25), '8000.00'), '8000.00'), ledger('Site Van Running', 'Indirect Expenses', '', '-600.00'), ledger('Gulf Trade Bank', 'Bank Accounts', '', '-20000.00'), ledger('Sand & Sea Capital', 'Capital Account', '', '32277.00'),
  item('Tile Adhesive 20kg Grey', 'Nos', lot('Main Location', 'Primary Batch', '60 Nos', '1200.00') + lot('Sharjah Store', 'Primary Batch', '20 Nos', '400.00')), item('Marble Skirting', 'Sq.Ft', lot('Main Location', 'Primary Batch', '10.25 Sq.Ft', '184.50')),
  item('Brass Tap 1/2 inch', 'Nos', lot('Main Location', 'Primary Batch', '40 Nos', '1380.00')), item('Epoxy Resin 1L', 'Nos', lot('Main Location', 'EP1', '12 Nos', '240.00', '31-Mar-2029') + lot('Sharjah Store', 'EP2', '5 Nos', '100.00', '30-Jun-2029'), 'yes'),
]
const sales = [sale('SI-101', `${Number(day(0).slice(0, 4)) - 1}-02-10`, 'Coral Bay Contracting LLC', 'Brass Tap 1/2 inch', 12, 34.5), sale('SI-377', day(-20), 'Pearl & Palm Trading', 'Marble Skirting', 10.25, 18, 'Sq.Ft'), sale('SI-402', day(-3), 'Coral Bay Contracting LLC', 'Brass Tap 1/2 inch', 30, 33)]
const wrap = (x: string) => `<ENVELOPE><HEADER/><BODY><IMPORTDATA><REQUESTDESC><STATICVARIABLES><SVCURRENTCOMPANY>${esc(CO)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC><REQUESTDATA>${x}</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`
const UNITS = `<TALLYMESSAGE><UNIT NAME="Nos"><ISSIMPLEUNIT>Yes</ISSIMPLEUNIT></UNIT></TALLYMESSAGE><TALLYMESSAGE><UNIT NAME="Sq.Ft"><ISSIMPLEUNIT>Yes</ISSIMPLEUNIT><DECIMALPLACES>2</DECIMALPLACES></UNIT></TALLYMESSAGE>`
const openTally = () => new Promise<void>(ok => {
  tally = createServer((req, res) => {
    const b: Buffer[] = []; req.on('data', d => b.push(d)).on('end', () => {
      const q = Buffer.concat(b).toString('utf8'); asked.push(q)
      let a = ''
      if (q.includes('PROfixs Companies')) a = `<ENVELOPE><BODY><DATA><COLLECTION>${[CO, 'Old Books 2019'].map(c => `<COMPANY NAME="${esc(c)}"><ALTMSTID TYPE="Number"> ${mst}</ALTMSTID><ALTVCHID TYPE="Number"> ${vch}</ALTVCHID></COMPANY>`).join('')}</COLLECTION></DATA></BODY></ENVELOPE>`
      else if (q.includes('List of Accounts') || q.includes('PROfixs ') || q.includes('Stock Query')) {
        const on = /<SVTODATE[^>]*>(\d{8})</.exec(q)?.[1] ?? '20260101', part = /<ID>PROfixs (\w+)</.exec(q)?.[1]
        // the stock of the adhesive by godown comes as it is now, after a sale of today: PROfixs must notice
        const live = tallyLive(wrap(UNITS + masters.join('')), `${on.slice(0, 4)}-${on.slice(4, 6)}-${on.slice(6)}`, { now: (i, x) => (i.startsWith('Tile') ? ' 3 Nos' : x) })
        const one = /<STOCKITEMNAME>([^<]+)</.exec(q)?.[1]
        a = one ? live.query(one.replace(/&amp;/g, '&')) : part === 'Ledgers' ? live.answers.ledgers : part === 'Bills' ? live.answers.bills : part === 'Items' ? live.answers.items : part === 'Stock' ? live.answers.batches : live.masters
      }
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
/** The whole panel, however long, on desktop and phone. */
const panel = async (page: Page, name: string) => {
  if (!process.env.ACC_SHOTS) return
  await expect(page.locator('.toast')).toHaveCount(0, { timeout: 15_000 })
  for (const [size, end] of [[DESK, ''], [PHONE, '-phone']] as const) { await page.setViewportSize(size); await noSpill(page); await page.getByTestId('tlive').screenshot({ path: join(process.env.ACC_SHOTS, `${name}${end}.png`) }) }
  await page.setViewportSize(DESK)
}
/** The same for a screen of another module. */
const both2 = async (page: Page, name: string) => { await shot(page, name); await page.setViewportSize(PHONE); await noSpill(page); await page.evaluate(() => window.scrollTo(0, 0)); await shot(page, `${name}-phone`); await page.setViewportSize(DESK) }
const open = async (page: Page, who = 'layla') => { await signIn(page, who); await go(page, '/#/settings/import'); await page.getByTestId('imp-src-live').click() }
const step = (page: Page) => page.getByTestId('tlive').getByRole('listitem').and(page.locator('[aria-current="step"]'))
const link = async (page: Page) => get(page, '/tally-link')
const tb = async (page: Page) => (await get(page, '/trial-balance')).rows.reduce((s: number, r: Row) => s + Number(r.debit), 0)
const has = async (page: Page, kind: string, q: string) => (await list(page, `/${kind}?q=${encodeURIComponent(q)}`)).length
let before = 0, after = 0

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
  // balances are offered first: what would be posted, to hold against Tally's trial balance
  await expect(page.getByTestId('tally-totals')).toBeVisible({ timeout: 60_000 }); await expect(page.getByTestId('tlive-bring-all')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('tally-totals')).toContainText('Agrees'); await expect(page.getByTestId('tally-totals').locator('tfoot')).toContainText('41,277.00')
  await expect(page.getByTestId('tlive-compare')).toContainText(String(Number(day(-1).slice(8))).padStart(2, '0')); await expect(page.getByTestId('tally-godown-Sharjah Store')).toBeVisible()
  await page.getByTestId('tally-part-customers').click(); await expect(page.getByTestId('tally-rows-customers')).toContainText('INV-88'); await expect(step(page)).toContainText('Check'); await panel(page, '05-check-balances')
  // masters only: nothing but a count
  await page.getByTestId('tlive-bring-masters').click(); await expect(page.getByTestId('tlive-preview')).toBeVisible({ timeout: 20_000 }); await expect(page.getByTestId('tally-totals')).toHaveCount(0); await expect(page.getByTestId('tlive-start-date')).toHaveCount(0)
  await expect(page.getByTestId('tlive-n-customers')).toContainText('3'); await expect(page.getByTestId('tlive-n-items')).toContainText('4'); await both(page, '05-check-masters')
  // the wrong company: chosen again without a new connector
  await page.getByTestId('tlive-other').click(); await expect(page.getByTestId('tlive-company')).toHaveValue(CO); await page.getByTestId('tlive-read').click(); await expect(page.getByTestId('tlive-preview')).toBeVisible()
  expect(await has(page, 'customers', 'Coral Bay'), 'nothing is added before Start').toBe(0)
})

test('3. live with masters only: everything comes in once, no balance or stock moves, and a new customer follows by itself', async ({ page }) => {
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

test('3b. on the start date the balances come in from the same screen: seen first, posted once, as in Tally', async ({ page }) => {
  await open(page); await page.getByTestId('tlive-balances').click()
  await expect(step(page)).toContainText('Check'); await expect(page.getByTestId('tally-totals')).toBeVisible({ timeout: 90_000 })
  // another start date reads Tally again for the day before it
  await page.getByTestId('tlive-start-date').fill(day(-3)); await expect.poll(async () => (await link(page)).startDate).toBe(day(-3)); await expect(page.getByTestId('tally-totals')).toBeVisible({ timeout: 90_000 })
  expect(asked.some(q => q.includes(`<SVTODATE TYPE="Date">${day(-4).replace(/-/g, '')}<`)), 'Tally was asked for that day').toBe(true)
  await page.getByTestId('tlive-start-date').fill(day(0)); await expect.poll(async () => (await link(page)).startDate).toBe(day(0)); await expect(page.getByTestId('tally-totals')).toBeVisible({ timeout: 90_000 })
  expect(asked.some(q => q.includes('Stock Query') && q.includes('Tile Adhesive')), 'stock that is not of that day is asked for again').toBe(true)
  const store = page.getByTestId('tally-godown-Sharjah Store'); expect(await store.evaluate(el => (el as HTMLSelectElement).selectedOptions?.[0]?.text ?? (el as HTMLInputElement).value ?? el.textContent)).toMatch(/sharjah/i)
  await panel(page, '20-balances')
  expect(await tb(page), 'nothing is posted before the button').toBe(before)
  await page.getByTestId('tlive-start').click(); await expect(page.getByTestId('tlive-facts')).toBeVisible({ timeout: 60_000 })
  await expect(page.getByTestId('tlive-log')).toContainText('Opening balances of'); await expect(page.getByTestId('tlive-log')).toContainText('4 open bills')
  for (const id of ['tlive-start', 'tlive-balances']) await expect(page.getByTestId(id), 'done once, so not offered again').toHaveCount(0)
  await panel(page, '21-live-with-balances')
  const rows = (await get(page, '/trial-balance')).rows as Row[], of = (n: string) => { const r = rows.find(x => x.name === n); return r ? Number(r.debit) - Number(r.credit) : 0 }
  expect(of('Gulf Trade Bank')).toBe(20000); expect(of('Site Van Running')).toBe(600); expect(of('Sand & Sea Capital')).toBe(-32277)
  after = await tb(page); await page.getByTestId('tlive-open-tb').click(); await expect(page.getByText('Gulf Trade Bank').first()).toBeVisible(); await shot(page, '22-trial-balance')
  // a later read brings no balance
  await open(page); mst++; await page.getByTestId('tlive-sync').click(); await expect(page.getByTestId('tlive-sync')).toBeEnabled({ timeout: 90_000 }); expect(await tb(page)).toBe(after)
})

test('3c. Finance sees the open bills and Warehouse the stock, by godown and batch; the file import does not post them twice', async ({ page }) => {
  await signIn(page, 'arjun')
  const inv = ((await list(page, '/sales-invoices?q=Coral%20Bay')) as Row[]).map(r => JSON.stringify(r)); for (const no of ['INV-88', 'INV-91']) expect(inv.some(r => r.includes(no)), `${no} is an invoice to collect`).toBe(true)
  await go(page, '/#/finance/balances'); await expect(page.getByText('Coral Bay Contracting LLC').first()).toBeVisible(); await both2(page, '23-finance-balances')
  await signIn(page, 'yousuf'); await go(page, '/#/inventory/stock'); const find = page.locator('main').getByPlaceholder(/search|filter/i).first(); if (await find.count()) await find.fill('Epoxy'); await expect(page.locator('main').getByText('Epoxy Resin 1L').first()).toBeVisible(); await both2(page, '24-warehouse-stock')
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
