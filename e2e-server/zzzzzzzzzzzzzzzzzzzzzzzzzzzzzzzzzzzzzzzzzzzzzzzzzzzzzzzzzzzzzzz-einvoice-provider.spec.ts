import { test, expect, type Page, type Browser, devices } from '@playwright/test'
import { forgetBranches } from './branch-memory'
import { startMockAsp } from '../server/mock/asp'

/* 25 Dec: the e-invoicing connection ready for any provider, in the browser, against a stand-in provider on this machine
   (server/mock/asp.ts, port 4197), from first step to last:
   - Finance connects a provider in Setup from a popup, saves its key, tests it, and switches sending and receiving on.
   - Send, no answer, tried again by the server by itself; Try again now; a rejection with its reason, then sent again.
   - A supplier's e-invoice arrives, becomes a bill filled in beside the supplier's PDF, is saved as a draft, submitted, and
     shows as in the books; a credit note is marked as dealt with; one that is not ours is set aside and brought back.
   - Live: the warning before it is switched on, and a document sent as a test counts as not sent.
   - Every role: Owner and Finance; Sales, Warehouse and HR see none of it; a Finance user of another branch sees only theirs.
   - Phone sizes, Arabic and dark. As a person works: no test-only submit or landing. */
test.use({ storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial' })
const PW = 'Profix-e2e-2026', START = 'quiet harbour lantern 47', KEY = 'mock-key-1234', PORT = 4197
const SHOTS = process.env.SHOTS_DIR
const shot = async (page: Page, name: string, at?: string) => { if (!SHOTS) return; if (at) await page.getByTestId(at).last().scrollIntoViewIfNeeded(); await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
let asp: Awaited<ReturnType<typeof startMockAsp>>
test.beforeAll(async () => { asp = await startMockAsp(PORT, KEY) })
test.afterAll(async () => { await asp.close() })
test.beforeEach(() => { forgetBranches(); Object.assign(asp.state, { mode: 'ok', reject: '', waits: 0 }) })
const signIn = async (page: Page, who: string) => { const r = await page.request.post('/api/auth/login', { data: { email: `${who}@marwacoast.example`, password: PW } }); expect(r.status(), await r.text()).toBe(200) }
const api = async (page: Page, method: 'get' | 'post' | 'put', path: string, data?: object): Promise<any> => { const r = await page.request[method]('/api' + path, data ? { data } : {}); expect(r.status(), `${path} ${await r.text()}`).toBe(200); return r.json() } // eslint-disable-line @typescript-eslint/no-explicit-any
const settle = async (page: Page) => { await page.waitForLoadState('networkidle').catch(() => {}); await page.waitForTimeout(300) }
const openTab = async (page: Page, tab: 'documents' | 'received' | 'setup') => { await page.goto('/#/finance/einvoicing'); await page.reload(); await settle(page); await page.getByTestId(`einv-tab-${tab}`).click() }
const openDoc = async (page: Page, no: string) => { await openTab(page, 'documents'); await page.getByTestId('einv-docs').getByRole('row', { name: new RegExp(no) }).first().click(); await expect(page.locator('main')).toContainText(`${no} ·`) }
const openReceived = async (page: Page, no: string) => { await openTab(page, 'received'); await page.getByTestId('einv-received').getByRole('row', { name: new RegExp(no) }).first().click(); await expect(page.getByTestId('einv-received-doc')).toBeVisible() }
const status = (page: Page) => page.getByTestId('einv-send-status')
const buttons = async (page: Page, want: string[]) => { for (const b of ['btn', 'again', 'retry', 'check']) await expect(page.getByTestId(`einv-send-${b}`), b).toHaveCount(want.includes(b) ? 1 : 0) }

const RUN = String(Date.now()).slice(-6), TRN = `100${RUN}000003`.slice(0, 15).padEnd(15, '3'), SUP = `Northgate Lighting ${RUN} LLC`, CLEAN = `Desert Breeze Cleaning ${RUN} LLC`, CLEAN_TRN = `101${RUN}000003`
let sup = '', cust = '', invs: { id: string; docNo: string }[] = [], po: R = {}, shj: R = {}
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const ubl = (o: { no: string; from: string; trn: string; order?: string; credit?: string; pdf?: string; lines: [string, string, number, number][] }) => {
  const net = o.lines.reduce((t, l) => t + l[2] * l[3], 0), vat = Math.round(net * 5) / 100, r = o.credit ? 'CreditNote' : 'Invoice', q = o.credit ? 'CreditedQuantity' : 'InvoicedQuantity', m = (v: number) => v.toFixed(2)
  return `<?xml version="1.0" encoding="UTF-8"?><${r} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${r}-2" xmlns:cac="c" xmlns:cbc="b"><cbc:ID>${o.no}</cbc:ID><cbc:IssueDate>${today()}</cbc:IssueDate><cbc:DocumentCurrencyCode>AED</cbc:DocumentCurrencyCode>${o.order ? `<cac:OrderReference><cbc:ID>${o.order}</cbc:ID></cac:OrderReference>` : ''}${o.credit ? `<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>${o.credit}</cbc:ID></cac:InvoiceDocumentReference></cac:BillingReference>` : ''}${
    o.pdf ? `<cac:AdditionalDocumentReference><cbc:ID>1</cbc:ID><cac:Attachment><cbc:EmbeddedDocumentBinaryObject mimeCode="application/pdf" filename="${o.no}.pdf">${o.pdf}</cbc:EmbeddedDocumentBinaryObject></cac:Attachment></cac:AdditionalDocumentReference>` : ''}
  <cac:AccountingSupplierParty><cac:Party><cac:PartyTaxScheme><cbc:CompanyID>${o.trn}</cbc:CompanyID></cac:PartyTaxScheme><cac:PartyLegalEntity><cbc:RegistrationName>${o.from}</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>Marwa Coast Trading LLC</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingCustomerParty>
  <cac:TaxTotal><cbc:TaxAmount currencyID="AED">${m(vat)}</cbc:TaxAmount></cac:TaxTotal><cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount currencyID="AED">${m(net)}</cbc:TaxExclusiveAmount><cbc:PayableAmount currencyID="AED">${m(net + vat)}</cbc:PayableAmount></cac:LegalMonetaryTotal>
  ${o.lines.map((l, i) => `<cac:${r}Line><cbc:ID>${i + 1}</cbc:ID><cbc:${q} unitCode="H87">${l[2]}</cbc:${q}><cbc:LineExtensionAmount currencyID="AED">${m(l[2] * l[3])}</cbc:LineExtensionAmount><cac:Item><cbc:Name>${l[1]}</cbc:Name>${l[0] ? `<cac:SellersItemIdentification><cbc:ID>${l[0]}</cbc:ID></cac:SellersItemIdentification>` : ''}</cac:Item><cac:Price><cbc:PriceAmount currencyID="AED">${l[3]}</cbc:PriceAmount></cac:Price></cac:${r}Line>`).join('')}</${r}>`
}
const arrive = (id: string, xml: string) => asp.state.inbox.push({ id, xml, taken: false })
const order = async (page: Page, wh: string) => {
  const o = await api(page, 'post', '/purchase-orders', { supplierId: sup, wh, lines: [{ sku: 'LED-12', qty: 10, unitPrice: '30' }, { sku: 'CBL-25', qty: 5, unitPrice: '100' }] })
  if (o.status === 'draft') await api(page, 'post', `/purchase-orders/${o.id}/confirm`, {})
  await api(page, 'post', `/purchase-orders/${o.id}/receive`, { lines: [{ lineNo: 1, qty: 6 }, { lineNo: 2, qty: 5 }] })
  return o
}
const pdf = async (page: Page, no: string) => { const p = await page.context().newPage(); await p.setContent(`<body style="font:16px Arial;padding:40px"><h2>${SUP}</h2><h1>TAX INVOICE</h1><p>Invoice no. <b>${no}</b></p><table border="1" cellpadding="8"><tr><th>Item</th><th>Qty</th><th>Price</th></tr><tr><td>LED-12</td><td>6</td><td>30.00</td></tr><tr><td>CBL-25</td><td>5</td><td>100.00</td></tr></table><p>Total with VAT <b>AED 714.00</b></p></body>`); const b = await p.pdf({ format: 'A4' }); await p.close(); return b.toString('base64') }

test('set up by API: a customer, invoices, a supplier, and part-received orders in two branches', async ({ page }) => {
  await signIn(page, 'layla')
  sup = (await api(page, 'post', '/suppliers', { name: SUP, trn: TRN, city: 'Dubai', country: 'AE' })).id
  cust = (await api(page, 'post', '/customers', { name: `Marina Fitout ${RUN}`, trn: `102${RUN}000003`, city: 'Dubai', state: 'Dubai', country: 'AE', vatTreatment: 'standard', address: 'Shop 2, Marina Walk' })).id
  po = await order(page, 'WH-DXB-MAIN'); shj = await order(page, 'WH-SHJ')
  for (let i = 0; i < 4; i++) invs.push(await api(page, 'post', '/sales-invoices', { customerId: cust, wh: 'WH-DXB-MAIN', deliver: true, lines: [{ sku: 'CBL-25', qty: 1 + i }] }))
  await signIn(page, 'arjun')
  await api(page, 'put', '/einvoicing/settings', { asp: 'flick', appointed: true, licenceNo: 'CN-1234567', legalName: 'Marwa Coast Trading LLC', address: 'Office 12, Al Quoz 3', city: 'Dubai', emirate: 'DXB', goLive: '2020-01-01' })
})

test('Finance connects a provider in a popup: required fields named, help on each, nothing can be switched on before the test', async ({ page }) => {
  await signIn(page, 'arjun'); await openTab(page, 'setup')
  await expect(page.getByTestId('einv-provider-name')).toHaveText('Test connection')
  await expect(page.getByTestId('einv-provider-test')).toHaveCount(0)
  await page.getByTestId('einv-provider-open').click()
  const f = page.getByTestId('einv-provider-form')
  await page.getByTestId('einv-provider-save').click()
  await expect(page.locator('.toast').last()).toContainText('Provider name, API address')
  await page.getByTestId('einv-p-name').fill('Stand-in ASP')
  await page.getByTestId('einv-p-baseUrl').fill('http://10.0.0.8/api')
  await page.getByTestId('einv-provider-save').click()
  await expect(page.locator('.toast').last()).toContainText('https://')
  await expect(f).toBeVisible(); await expect(page.getByTestId('einv-p-name')).toHaveValue('Stand-in ASP')
  await page.getByTestId('einv-p-baseUrl').fill(asp.url)
  await expect(page.getByTestId('einv-p-headerName')).toHaveCount(0)
  await page.getByTestId('einv-p-auth').selectOption('oauth'); await expect(page.getByTestId('einv-p-tokenUrl')).toBeVisible()
  await page.getByTestId('einv-p-auth').selectOption('bearer')
  await shot(page, '01-connect-provider')
  await page.getByTestId('einv-p-more').click(); await expect(page.getByTestId('einv-p-submitPath')).toHaveValue('/documents')
  await shot(page, '02-provider-api-details', 'einv-p-more')
  await page.getByTestId('einv-provider-save').click(); await expect(f).toHaveCount(0)
  await expect(page.getByTestId('einv-provider')).toContainText('Stand-in ASP'); await expect(page.getByTestId('einv-provider')).toContainText('Sandbox')
  for (const b of ['einv-test', 'einv-sending-on', 'einv-receiving-on', 'einv-key-remove']) await expect(page.getByTestId(b)).toHaveCount(0)
  await page.getByTestId('einv-key').fill('a-wrong-key'); await page.getByTestId('einv-key-save').click()
  await page.getByTestId('einv-test').click()
  await expect(page.getByTestId('einv-test-result')).toHaveText('Failed'); await expect(page.getByTestId('einv-test-note')).toContainText('did not accept the key (401)')
  await expect(page.getByTestId('einv-sending-on')).toHaveCount(0)
  await shot(page, '03-wrong-key', 'einv-connection')
  await page.getByTestId('einv-key').fill(KEY); await page.getByTestId('einv-key-save').click(); await expect(page.getByTestId('einv-key-hint')).toHaveText('…1234')
  await page.getByTestId('einv-test').click(); await expect(page.getByTestId('einv-test-result')).toHaveText('Passed')
  await page.getByTestId('einv-sending-on').click(); await expect(page.getByTestId('einv-sending')).toHaveText('Sending is on'); await expect(page.getByTestId('einv-sending-on')).toHaveCount(0)
  await page.getByTestId('einv-receiving-on').click(); await expect(page.getByTestId('einv-receiving')).toHaveText('Receiving is on'); await expect(page.getByTestId('einv-receiving-on')).toHaveCount(0)
  await expect(page.getByTestId('einv-sandbox')).toContainText('sandbox')
  await shot(page, '04-sandbox-on', 'einv-connection')
})

test('no answer: the server tries again by itself, and Try again now does it at once', async ({ page }) => {
  test.setTimeout(180_000)
  await signIn(page, 'arjun')
  asp.state.mode = 'down'
  for (const i of [invs[0]!, invs[1]!]) {
    await openDoc(page, i.docNo); await buttons(page, ['btn'])
    await page.getByTestId('einv-send-btn').click()
    await expect(status(page)).toHaveText('Queued (test)'); await buttons(page, ['retry'])
  }
  await expect(page.getByTestId('einv-send-queued')).toContainText('(503)'); await expect(page.getByTestId('einv-send-queued')).toContainText('tries again by itself')
  await shot(page, '05-no-answer', 'einv-send')
  asp.state.mode = 'ok'
  await page.getByTestId('einv-send-retry').click()
  await expect(status(page)).toHaveText('Sent (test)'); await buttons(page, ['check'])
  // the first one is left to the server: one minute, and its look every half minute
  await expect.poll(async () => (await api(page, 'get', `/einvoicing/invoice/${invs[0]!.id}`)).send.status, { timeout: 110_000, intervals: [3000] }).toBe('sent')
  await openDoc(page, invs[0]!.docNo); await page.getByTestId('einv-send-history').click()
  await expect(page.getByTestId('einv-send-attempts')).toContainText('PROfixs · Send: Sent')
  await shot(page, '06-tried-again-by-itself', 'einv-send')
  await page.getByTestId('einv-send-check').click()
  await expect(status(page)).toHaveText('Accepted (test)'); await buttons(page, [])
})

test('rejected: the reason is shown, it can be sent again, and is accepted; a second user is told once', async ({ page }) => {
  await signIn(page, 'arjun'); asp.state.reject = 'Buyer 0235 is not registered to receive e-invoices'
  await openDoc(page, invs[2]!.docNo); await page.getByTestId('einv-send-btn').click(); await expect(status(page)).toHaveText('Sent (test)')
  await page.getByTestId('einv-send-check').click()
  await expect(status(page)).toHaveText('Rejected (test)'); await expect(page.getByTestId('einv-send-reason')).toContainText('BR-AE-01: Buyer 0235 is not registered'); await buttons(page, ['again'])
  await shot(page, '07-rejected', 'einv-send')
  asp.state.reject = ''
  await page.getByTestId('einv-send-again').click(); await expect(status(page)).toHaveText('Sent (test)'); await buttons(page, ['check'])
  await page.getByTestId('einv-send-check').click(); await expect(status(page)).toHaveText('Accepted (test)'); await buttons(page, [])
})

test('received: a supplier\'s e-invoice becomes a draft bill beside their PDF, then the bill, matched to its order', async ({ page }) => {
  await signIn(page, 'arjun')
  arrive('a1', ubl({ no: `NL-${RUN}`, from: SUP, trn: TRN, order: po.docNo, pdf: await pdf(page, `NL-${RUN}`), lines: [['LED-12', 'LED panel', 6, 30], ['CBL-25', 'Cable', 5, 100]] }))
  arrive('a2', ubl({ no: `DB-${RUN}`, from: CLEAN, trn: CLEAN_TRN, lines: [['', 'Office cleaning, December', 1, 400]] }))
  arrive('a3', ubl({ no: `NC-${RUN}`, from: SUP, trn: TRN, credit: `NL-${RUN}`, lines: [['LED-12', 'LED panel returned', 1, 30]] }))
  arrive('a4', ubl({ no: `SH-${RUN}`, from: SUP, trn: TRN, order: shj.docNo, lines: [['LED-12', 'LED panel', 6, 30]] }))
  arrive('a5', '<html>not an invoice</html>')
  await openTab(page, 'received'); await page.getByTestId('einv-receive').click()
  await expect(page.locator('.toast').last()).toContainText(/supplier e-invoices? came|Nothing new/)
  await expect(page.getByTestId(`einv-received-status-NL-${RUN}`)).toContainText('New')
  await shot(page, '08-received-list')
  await openReceived(page, `NL-${RUN}`)
  await expect(page.getByTestId('einv-received-lines').locator('tbody tr')).toHaveCount(2)
  for (const [b, n] of [['make', 1], ['aside', 1], ['done', 0], ['back', 0], ['draft', 0]] as const) await expect(page.getByTestId(`einv-received-${b}`), b).toHaveCount(n)
  await shot(page, '09-received-invoice', 'einv-received-doc')
  await page.getByTestId('einv-received-make').click()
  await expect(page.getByTestId('bill-ref')).toHaveValue(`NL-${RUN}`)
  await expect(page.getByTestId('bill-paper').locator('canvas')).toHaveCount(1)
  await expect(page.getByTestId('bill-read')).toHaveCount(0)
  const pts = page.getByTestId('bill-points'); await expect(pts).toHaveAttribute('data-left', '1'); await expect(page.getByTestId('bill-point-test_einvoice')).toBeVisible()
  await shot(page, '10-bill-filled-in')
  await page.getByTestId('bill-save').click(); await expect(page.getByTestId('bill-save')).toHaveCount(0)
  await openReceived(page, `NL-${RUN}`)
  await expect(page.getByTestId(`einv-received-status-NL-${RUN}`)).toContainText('On a draft bill'); await expect(page.getByTestId('einv-received-make')).toHaveCount(0); await expect(page.getByTestId('einv-received-aside')).toHaveCount(0)
  await shot(page, '11-on-a-draft', 'einv-received-doc')
  await page.getByTestId('einv-received-draft').click(); await expect(page.getByTestId('pdraft-view')).toBeVisible()
  await expect(page.getByTestId('pdraft-submit')).toHaveCount(0)
  await page.getByTestId('pdraft-edit').click(); await page.getByTestId('bill-point-test_einvoice').locator('input').check(); await expect(pts).toHaveAttribute('data-left', '0')
  await page.getByTestId('bill-save').click(); await expect(page.getByTestId('bill-save')).toHaveCount(0)
  await openReceived(page, `NL-${RUN}`); await page.getByTestId('einv-received-draft').click(); await page.getByTestId('pdraft-submit').click()
  await expect.poll(async () => (await api(page, 'get', '/einvoicing/received')).find((x: R) => x.no === `NL-${RUN}`).status).toBe('billed')
  await openReceived(page, `NL-${RUN}`); await expect(page.getByTestId(`einv-received-status-NL-${RUN}`)).toContainText('In the books')
  for (const b of ['make', 'aside', 'done', 'back', 'draft']) await expect(page.getByTestId(`einv-received-${b}`), b).toHaveCount(0)
  await shot(page, '12-in-the-books', 'einv-received-doc')
  await page.getByTestId('einv-received-bill').click(); await expect(page.locator('.drawer').last()).toContainText(`NL-${RUN}`); await expect(page.locator('.drawer').last()).toContainText('714.00')
})

test('received: an unknown supplier is added from the bill without losing it; a credit note, one set aside, one unreadable', async ({ page }) => {
  await signIn(page, 'arjun')
  await openReceived(page, `DB-${RUN}`); await page.getByTestId('einv-received-make').click()
  await expect(page.getByTestId('bill-ref')).toHaveValue(`DB-${RUN}`)
  await expect(page.getByTestId('bill-point-supplier_new')).toContainText(CLEAN)
  await shot(page, '13-unknown-supplier')
  await openReceived(page, `NC-${RUN}`)
  await expect(page.getByTestId('einv-received-credit')).toContainText(`It credits invoice NL-${RUN}, which is bill`); await expect(page.getByTestId('einv-received-make')).toHaveCount(0)
  await shot(page, '14-credit-note', 'einv-received-doc')
  await page.getByTestId('einv-received-done').click(); await expect(page.getByTestId('einv-received-handled')).toContainText('Marked as dealt with by'); await expect(page.getByTestId('einv-received-done')).toHaveCount(0)
  await openReceived(page, `DB-${RUN}`); await page.getByTestId('einv-received-aside').click()
  await expect(page.getByTestId('einv-aside-save')).toBeDisabled()
  await page.getByTestId('einv-aside-note').fill('Sent to us twice'); await shot(page, '15-set-aside'); await page.getByTestId('einv-aside-save').click()
  await expect(page.getByTestId('einv-received-handled')).toContainText('Sent to us twice'); await expect(page.getByTestId('einv-received-make')).toHaveCount(0)
  await page.getByTestId('einv-received-back').click(); await expect(page.getByTestId('einv-received-make')).toBeVisible()
  await openReceived(page, 'No number'); await expect(page.getByTestId('einv-received-problem')).toContainText('could not be read')
  await shot(page, '16-cannot-be-read', 'einv-received-doc')
})

test('the Owner adds the unknown supplier in a popup over the bill, and it is chosen in it', async ({ page }) => {
  await signIn(page, 'layla'); await openReceived(page, `DB-${RUN}`); await page.getByTestId('einv-received-make').click()
  await page.getByTestId('bill-new-supplier').click()
  await expect(page.getByTestId('party-name')).toHaveValue(CLEAN)
  await shot(page, '17-new-supplier-popup')
  const form = page.getByRole('dialog').last(); await form.getByLabel(/^Phone/).first().fill('501234567'); await form.getByLabel(/^Address line 1/).first().fill('Office 4, Deira'); await form.getByTestId('party-licence-expiry').fill('2099-06-30')
  await page.getByTestId('party-save').click()
  await expect(page.getByTestId('bill-point-supplier_new')).toHaveAttribute('data-done', 'true'); await expect(page.getByTestId('bill-ref')).toHaveValue(`DB-${RUN}`)
})

test('roles: Sales, Warehouse and HR do not reach e-invoicing; a Finance user of Sharjah sees only what is theirs', async ({ page, browser }) => {
  for (const who of ['aisha', 'yousuf', 'mariam']) {
    await signIn(page, who); expect((await page.request.get('/api/einvoicing/received')).status()).toBe(403)
    await page.goto('/#/finance/einvoicing'); await page.reload(); await settle(page); await expect(page.getByTestId('einv-tab-received')).toHaveCount(0)
  }
  await shot(page, '18-other-roles')
  await signIn(page, 'layla')
  const email = `fin.shj.${RUN}@marwacoast.example`
  await api(page, 'post', '/users', { name: 'Finance Sharjah', email, roleId: (await api(page, 'get', '/users')).find((u: R) => u.email.startsWith('arjun')).roleId, branches: ['BR-SHJ'], password: START })
  const p2 = await (await browser.newContext({ baseURL: 'http://localhost:4100', timezoneId: 'Asia/Dubai', viewport: { width: 1440, height: 900 } })).newPage()
  const r = await p2.request.post('/api/auth/login', { data: { email, password: START } }); expect(r.status(), await r.text()).toBe(200)
  await api(p2, 'post', '/auth/change-password', { current: START, next: `${START} two` })
  await openTab(p2, 'received')
  // the credit note is for a Dubai bill, so it is Dubai's too
  await expect(p2.getByTestId(`einv-received-status-SH-${RUN}`)).toBeVisible(); await expect(p2.getByTestId(`einv-received-status-NC-${RUN}`)).toHaveCount(0); await expect(p2.getByTestId(`einv-received-status-NL-${RUN}`)).toHaveCount(0)
  await shot(p2, '19-sharjah-finance'); await p2.context().close()
})

const small = async (browser: Browser, d: 'iPhone 13' | 'Pixel 7', size: { width: number; height: number }) => (await browser.newContext({ baseURL: 'http://localhost:4100', timezoneId: 'Asia/Dubai', viewport: size, isMobile: true, hasTouch: true, userAgent: devices[d].userAgent, reducedMotion: 'reduce' })).newPage()
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
test('phones: Setup, the provider popup and Received fit and work', async ({ browser }) => {
  for (const [d, size, n] of [['iPhone 13', { width: 390, height: 844 }, 'iphone'], ['Pixel 7', { width: 412, height: 915 }, 'android']] as const) {
    const page = await small(browser, d, size); await signIn(page, 'arjun')
    await openTab(page, 'setup'); await fits(page); await page.getByTestId('einv-provider-open').click(); await page.getByTestId('einv-p-more').click(); await fits(page)
    await expect(page.getByTestId('einv-provider-save')).toBeInViewport({ ratio: 1 }); await shot(page, `20-${n}-provider`)
    await openTab(page, 'received'); await fits(page); await shot(page, `21-${n}-received`)
    await page.getByTestId('einv-received').getByText(`SH-${RUN}`).first().click(); await expect(page.getByTestId('einv-received-make')).toBeVisible(); await fits(page); await shot(page, `22-${n}-received-one`, 'einv-received-doc')
    await page.context().close()
  }
})

test('Arabic: the new parts are translated and read from the right', async ({ page }) => {
  await signIn(page, 'arjun'); await openTab(page, 'received')
  if ((await page.locator('html').getAttribute('dir')) !== 'rtl') await page.getByTestId('lang-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await expect(page.locator('main')).toContainText('الفواتير الإلكترونية من الموردين'); await shot(page, '23-arabic-received')
  await page.getByTestId('einv-tab-setup').click(); await expect(page.getByTestId('einv-connection')).toContainText('الاستلام مفعّل'); await shot(page, '24-arabic-setup', 'einv-connection')
  await page.getByTestId('einv-provider-open').click(); await page.getByTestId('einv-p-more').click(); await shot(page, '25-arabic-provider')
  await page.getByTestId('einv-provider-form').getByRole('button', { name: 'إلغاء' }).click(); await page.getByTestId('lang-toggle').click()
})

test('live: the key is asked for again, a warning comes before the switch, and a test send counts as not sent', async ({ page }) => {
  await signIn(page, 'arjun'); await openTab(page, 'setup')
  await page.getByTestId('einv-provider-open').click(); await expect(page.getByTestId('einv-p-moved')).toHaveCount(0)
  await page.getByTestId('einv-p-env').selectOption('live'); await expect(page.getByTestId('einv-p-moved')).toBeVisible(); await shot(page, '26-to-live')
  await page.getByTestId('einv-provider-save').click()
  await expect(page.getByTestId('einv-sending')).toHaveText('Sending is off'); await expect(page.getByTestId('einv-connection')).toContainText('no key saved')
  await page.getByTestId('einv-key').fill(KEY); await page.getByTestId('einv-key-save').click(); await page.getByTestId('einv-test').click(); await expect(page.getByTestId('einv-test-result')).toHaveText('Passed')
  await page.getByTestId('einv-sending-on').click(); await expect(page.getByTestId('einv-live-warn')).toBeVisible(); await expect(page.getByTestId('einv-sending')).toHaveText('Sending is off'); await shot(page, '27-live-warning', 'einv-connection')
  await page.getByTestId('einv-sending-on').click(); await expect(page.getByTestId('einv-sending')).toHaveText('Sending is on')
  asp.state.docs = []
  await openDoc(page, invs[2]!.docNo); await expect(page.getByTestId('einv-live')).toContainText('Stand-in ASP'); await expect(status(page)).toHaveText('Not sent'); await buttons(page, ['btn'])
  await page.getByTestId('einv-send-btn').click(); await expect(status(page)).toHaveText('Sent'); await page.getByTestId('einv-send-check').click(); await expect(status(page)).toHaveText('Accepted'); await buttons(page, [])
  await shot(page, '28-live-accepted', 'einv-send')
})

test('back to the test connection: samples come when asked, the real status stays, and everything is switched off at the end', async ({ page }) => {
  await signIn(page, 'arjun'); await openTab(page, 'setup')
  await page.getByTestId('einv-provider-test').click(); await expect(page.getByTestId('einv-provider-name')).toHaveText('Test connection'); await expect(page.getByTestId('einv-provider-test')).toHaveCount(0)
  await page.getByTestId('einv-key').fill('sk_test_e2e_PROFIX_7Q4z'); await page.getByTestId('einv-key-save').click(); await page.getByTestId('einv-test').click(); await page.getByTestId('einv-receiving-on').click()
  await openTab(page, 'received'); await page.getByTestId('einv-receive').click(); await expect(page.getByTestId('einv-received-status-SAMPLE-0001')).toBeVisible(); await expect(page.getByTestId('einv-received-status-SAMPLE-0003')).toBeVisible()
  await openDoc(page, invs[2]!.docNo); await expect(status(page)).toHaveText('Accepted'); await buttons(page, [])
  await openTab(page, 'setup'); await page.getByTestId('einv-receiving-off').click(); await expect(page.getByTestId('einv-receiving')).toHaveText('Receiving is off')
  await page.getByTestId('einv-key-remove').click(); await expect(page.getByTestId('einv-connection')).toContainText('no key saved')
})
