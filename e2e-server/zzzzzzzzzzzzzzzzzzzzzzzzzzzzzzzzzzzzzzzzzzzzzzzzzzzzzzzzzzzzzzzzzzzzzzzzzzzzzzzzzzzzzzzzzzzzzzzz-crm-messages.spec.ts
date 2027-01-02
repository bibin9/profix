import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { startSmtpSink, type SunkMail } from '../server/tests/smtp-sink'
import { hook, startMetaSink, WA_SECRET, WA_TOKEN, type SunkWa } from '../server/tests/meta-sink'

/* CRM stage 3a and 3b: campaigns that really go out, messages with customers and leads, the Conversations screen, message templates
   and the WhatsApp settings, as every role. The mail server and WhatsApp are stand-ins on this machine: nothing leaves it.
   Screenshots go to CRM_SHOTS. */
const PW = 'Profix-e2e-2026', DIR = process.env.CRM_SHOTS, T = String(Date.now() % 100000).padStart(5, '0'), CITY = 'Umm Al Quwain', PHONE = '104412345678901'
let n = 0
const shot = async (page: Page, name: string, full = false) => { n++; if (DIR) { if (full) await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(700); await page.screenshot({ path: `${DIR}/${String(n).padStart(2, '0')}-${name}.png`, fullPage: full }) } }
const day = (k: number) => new Date(Date.now() + 4 * 3600e3 + k * 86400e3).toISOString().slice(0, 10)
async function signIn(page: Page, who: string) {
  await page.context().clearCookies(); await page.goto('/')
  await page.getByTestId('login-email').fill(`${who}@marwacoast.example`); await page.getByTestId('login-password').fill(PW); await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-menu')).toBeVisible({ timeout: 20_000 })
}
const open = async (page: Page, at: string) => { await page.goto(`/#/${at}`); await page.reload() }
const convOf = async (page: Page, q: string) => { await page.getByTestId('conv-search').fill(q); await expect(page.getByTestId('conv-row')).toHaveCount(1); await page.getByTestId('conv-row').click() }
const toast = (page: Page, text: string | RegExp) => expect(page.locator('.toast', { hasText: text }).last()).toBeVisible()
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
test.use({ actionTimeout: 10_000, viewport: { width: 1360, height: 950 } })
test.describe.configure({ mode: 'serial', timeout: 90_000 })
let api: APIRequestContext, smtp: { mails: SunkMail[]; close: () => Promise<void> }, meta: { sent: SunkWa[]; close: () => Promise<void> }, cust: R = {}, lead: R = {}, deal: R = {}, quote: R = {}, aisha = ''
const get = async (u: string) => (await api.get(`/api${u}`)).json() as Promise<R>
const put = async (u: string, data: object) => { const r = await api.put(`/api${u}`, { data }); expect(r.ok(), `${u} ${await r.text()}`).toBeTruthy(); return r.json() as Promise<R> }
const post = async (u: string, data: object) => { const r = await api.post(`/api${u}`, { data }); expect(r.ok(), `${u} ${await r.text()}`).toBeTruthy(); return r.json() as Promise<R> }
const wrote = async (from: string, body: string) => { const h = hook(PHONE, { contacts: [{ wa_id: from, profile: { name: 'Someone' } }], messages: [{ from, id: `wamid.in.${Date.now()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body } }] }); expect((await api.post('/api/public/whatsapp', { headers: h.headers, data: h.body })).status()).toBe(200) }
const mobile = (k: number) => `+97150${T}${String(k).padStart(2, '0')}`

test.beforeAll(async ({ playwright }) => {
  smtp = await startSmtpSink(4198); meta = await startMetaSink(4196)
  api = await playwright.request.newContext({ baseURL: 'http://localhost:4100' }); await api.post('/api/auth/login', { data: { email: 'layla@marwacoast.example', password: PW } })
  aisha = (await get('/crm-setup')).people.find((p: R) => p.name.startsWith('Aisha')).id
  cust = await post('/customers', { name: `Palm Fitout ${T}`, contact: 'Huda Karam', phone: mobile(1), email: `huda${T}@palm.example`, city: CITY, category: 'Contractor', slab: 'A', creditDays: 30, salesmanId: aisha })
  const person = (name: string, email: string, phone: string, optIn: boolean) => post('/contacts', { name, partyType: 'customer', partyId: cust.id, role: 'Buyer', email, phone, optIn })
  await person('Rana Saleh', `rana${T}@palm.example`, mobile(2), true); await person('Omar Bad', `reject${T}@palm.example`, mobile(3), true); await person('Nadia No', `nadia${T}@palm.example`, mobile(4), false)
  lead = await post('/leads', { name: `Bilal ${T}`, company: `Bilal Cafe ${T}`, email: `bilal${T}@cafe.example`, phone: mobile(5), source: 'Referral', city: CITY, estValue: 700, ownerId: aisha, branchId: 'BR-DXB' })
  deal = await post('/deals', { title: `Palm lobby ${T}`, customerId: cust.id, expectedClose: day(5), amount: '8000', ownerId: aisha, branchId: 'BR-DXB' })
  quote = await post('/quotations', { customerId: cust.id, branchId: 'BR-DXB', date: day(0), wh: 'WH-DXB-MAIN', validDays: 20, lines: [{ sku: 'LED-18', qty: 40, unitPrice: '95' }] })
})
test.afterAll(async () => { await api.put('/api/settings/mail', { data: { enabled: false, host: '', port: 587, secure: false, username: '', clearPassword: true, fromName: '', fromEmail: '', replyTo: '', bcc: '' } }); await api.put('/api/settings/whatsapp', { data: { enabled: false, phoneNumberId: '', wabaId: '' } }); await smtp.close(); await meta.close(); await api.dispose() })

test('before email and WhatsApp are set up: it says so, and WhatsApp opens in the user\'s own app and is kept', async ({ page }) => {
  await page.addInitScript(() => { (window as unknown as { opened: string[] }).opened = []; window.open = ((u: string) => { (window as unknown as { opened: string[] }).opened.push(u); return null }) as typeof window.open })
  await signIn(page, 'aisha'); await open(page, 'crm/leads'); await page.getByRole('row', { name: new RegExp(`Bilal ${T}`) }).click()
  await expect(page.getByTestId('msgs-lead')).toContainText('No emails or WhatsApp messages yet'); await page.getByTestId('msg-write').click()
  await expect(page.getByTestId('msg-why')).toContainText('Email sending is not set up yet'); await expect(page.getByTestId('msg-send')).toHaveCount(0); await shot(page, 'write-email-not-set-up')
  await page.getByTestId('msg-channel').selectOption('WhatsApp'); await expect(page.getByTestId('msg-open')).toBeDisabled()
  await page.getByTestId('msg-body').fill('Hello {contact}, shall we meet on Sunday?'); await shot(page, 'write-in-my-own-whatsapp'); await page.getByTestId('msg-open').click(); await toast(page, 'Written down')
  expect(decodeURIComponent((await page.evaluate(() => (window as unknown as { opened: string[] }).opened))[0]!)).toContain(`Hello Bilal ${T}, shall we meet`)
  await expect(page.getByTestId('msgs-lead')).toContainText('Opened in WhatsApp'); await expect(page.getByTestId('msgs-lead')).toContainText(`Hello Bilal ${T}`)
  // the lead was contacted
  expect((await get('/leads') as unknown as R[]).find(x => x.id === lead.id)!.status).toBe('Contacted')
  // one that came by email outside PROfixs is written down
  await page.getByTestId('msg-note').click(); await expect(page.getByTestId('msg-save')).toBeDisabled(); await page.getByTestId('msg-channel').selectOption('Email'); await page.getByTestId('msg-subject').fill('Your offer'); await page.getByTestId('msg-body').fill('Sunday 11 is fine.'); await shot(page, 'note-an-email-received'); await page.getByTestId('msg-save').click(); await toast(page, 'Written down')
  await expect(page.getByTestId('msgs-lead').getByTestId('msg-in')).toContainText('Sunday 11 is fine.'); await page.getByTestId('msgs-lead').scrollIntoViewIfNeeded(); await shot(page, 'lead-with-messages')
})

test('Owner connects WhatsApp and prepares the templates; a sales person sees neither form', async ({ page }) => {
  await put('/settings/mail', { enabled: true, host: '127.0.0.1', port: 4198, secure: false, username: 'sales@marwacoast.example', password: 'app-password', fromName: 'Marwa Coast', fromEmail: 'sales@marwacoast.example', replyTo: '', bcc: '' })
  await signIn(page, 'layla'); await open(page, 'settings/whatsapp'); await expect(page.getByTestId('was-state')).toContainText('Off'); await expect(page.getByTestId('was-save')).toBeDisabled()
  await page.getByTestId('was-phone').fill(PHONE); await page.getByTestId('was-waba').fill('10987654321'); await page.getByTestId('was-token').fill('wrong-token-that-is-long-enough'); await page.getByTestId('was-secret').fill(WA_SECRET); await page.getByTestId('was-on').check()
  await page.getByTestId('was-save').click(); await toast(page, /did not accept the access token/); await page.getByTestId('was-token').fill(WA_TOKEN); await page.getByTestId('was-save').click(); await toast(page, 'Connected: PROfixs sends from')
  await expect(page.getByTestId('was-state')).toContainText('+97145550100'); await expect(page.getByTestId('was-hook')).toContainText('/api/public/whatsapp'); await expect(page.locator('body')).not.toContainText(WA_TOKEN); await shot(page, 'whatsapp-settings', true)
  await open(page, 'crm/settings'); await page.getByTestId('crm-tab-templates').click(); await page.getByTestId('tpl-new').click(); await expect(page.getByTestId('tpl-save')).toBeDisabled()
  await page.getByTestId('tpl-name').fill(`Thanks ${T}`); await page.getByTestId('tpl-subject').fill('Thank you, {contact}'); await page.getByTestId('tpl-body').fill('Dear {contact},\n\nThank you for your visit.\n\n{user}, {company}'); await shot(page, 'new-message-template'); await page.getByTestId('tpl-save').click(); await toast(page, 'Template saved')
  await page.getByTestId('tpl-meta').click(); await toast(page, '1 added, 0 already here'); await expect(page.getByTestId('tpl-table')).toContainText('led_offer'); await shot(page, 'message-templates')
  await page.getByTestId('send-rate').fill('0'); await expect(page.getByTestId('send-rate-save')).toBeDisabled(); await page.getByTestId('send-rate').fill('60'); await page.getByTestId('send-rate-save').click(); await toast(page, 'Saved')
  await signIn(page, 'aisha'); await open(page, 'crm/settings'); await expect(page.getByTestId('crm-tab-templates')).toHaveCount(0)
})

test('an email campaign: who it reaches and why not, a new template from the form, sent, one refused, corrected and sent again', async ({ page }) => {
  await signIn(page, 'aisha'); await open(page, 'crm/campaigns'); await page.getByTestId('cmp-new').click(); await page.getByTestId('cmp-name').fill(`LED offer ${T}`); await page.getByTestId('cmp-budget').fill('500')
  for (const x of await page.getByTestId('cmp-form').locator('label.check', { hasText: CITY }).all()) await x.click()
  await expect(page.getByTestId('cmp-reach')).toContainText('2 people'); await expect(page.getByTestId('cmp-reach')).toContainText('1 did not agree to marketing')
  await page.getByTestId('cmp-more').click(); await page.getByTestId('cmp-bought').selectOption('never'); await expect(page.getByTestId('cmp-reach')).toContainText('2 people'); await page.getByTestId('cmp-min').fill('100'); await expect(page.getByTestId('cmp-reach')).toContainText('0 people'); await page.getByTestId('cmp-min').fill(''); await expect(page.getByTestId('cmp-reach')).toContainText('2 people')
  await expect(page.getByTestId('cmp-template-new')).toHaveCount(0) // templates are the sales manager's
  await page.getByTestId('cmp-template').selectOption({ label: `Thanks ${T}` }); await expect(page.getByTestId('cmp-subject')).toHaveValue('Thank you, {contact}'); await page.getByTestId('cmp-message').fill('Dear {contact}, LED panels are 8% off this month.'); await shot(page, 'new-campaign', true); await page.getByTestId('cmp-save').click(); await toast(page, 'Campaign created')
  await expect(page.getByTestId('cmp-ready')).toContainText('2 people'); await page.getByTestId('cmp-send').click(); await expect(page.getByTestId('cmp-ask')).toContainText('cannot be called back'); await shot(page, 'send-the-campaign'); await page.getByTestId('cmp-ask-yes').click(); await toast(page, 'going out')
  await expect(page.getByTestId('cmp-n-sent')).toContainText('1', { timeout: 40_000 }); await expect(page.getByTestId('cmp-n-failed')).toContainText('1', { timeout: 40_000 }); await expect(page.getByTestId('cmp-send')).toHaveCount(0); await expect(page.getByTestId('cmp-stop')).toHaveCount(0)
  await page.getByTestId('cmp-fails').click(); await expect(page.getByTestId('cmp-send-box')).toContainText('Omar Bad'); await shot(page, 'campaign-sent', true)
  const mail = smtp.mails.find(m => m.to.some(x => x.includes(`rana${T}`)))!; expect(mail.data).toContain('Rana Saleh'); expect(mail.data).toContain('/api/public/stop/')
  // the address is corrected on the contact, then only that one goes again
  const omar = (await get('/contacts') as unknown as R[]).find(x => x.name === 'Omar Bad' && x.partyId === cust.id)!
  await open(page, 'crm/contacts'); await page.getByTestId('con-filter').fill(`Palm Fitout ${T}`); await page.getByTestId(`con-edit-${omar.id}`).click(); await page.getByTestId('con-edit-email').fill(`rana${T}@palm.example`); await page.getByTestId('con-edit-save').click(); await toast(page, 'is already a contact')
  await page.getByTestId('con-edit-email').fill(`omar${T}@palm.example`); await shot(page, 'correct-a-contact'); await page.getByTestId('con-edit-save').click(); await toast(page, 'Contact saved')
  await open(page, 'crm/campaigns'); await page.getByRole('row', { name: new RegExp(`LED offer ${T}`) }).click()
  const before = smtp.mails.length; await page.getByTestId('cmp-retry').click(); await expect(page.getByTestId('cmp-n-sent')).toContainText('2', { timeout: 40_000 }); expect(smtp.mails.length).toBe(before + 1); await expect(page.getByTestId('cmp-retry')).toHaveCount(0)
  // the one who stops from the email is left out from now on
  const stop = /https?:\/\/[^\s"<>]*\/api\/public\/stop\/[\w-]+/.exec(mail.data.replace(/=\r?\n/g, '').replace(/=3D/g, '='))![0]; await page.goto(stop); await shot(page, 'customer-stops-offers'); await page.getByRole('button').first().click(); await shot(page, 'customer-stopped')
  expect((await get('/contacts') as unknown as R[]).find(x => x.name === 'Rana Saleh' && x.partyId === cust.id)!.optIn).toBe(false)
})

test('a WhatsApp campaign takes an approved template, is scheduled and stopped, then sent; delivered and read come back', async ({ page }) => {
  await signIn(page, 'layla'); await open(page, 'crm/campaigns'); await page.getByTestId('cmp-new').click(); await page.getByTestId('cmp-name').fill(`WA offer ${T}`); await page.getByTestId('cmp-channel').selectOption('WhatsApp')
  for (const x of await page.getByTestId('cmp-form').locator('label.check', { hasText: CITY }).all()) await x.click()
  await expect(page.getByTestId('cmp-message')).toHaveAttribute('contenteditable', 'false'); await page.getByTestId('cmp-save').click(); await toast(page, 'Campaign created'); await expect(page.getByTestId('cmp-why')).toContainText('Meta has approved'); await expect(page.getByTestId('cmp-send')).toHaveCount(0); await shot(page, 'campaign-says-what-is-missing')
  await page.getByTestId('cmp-edit').click(); const pop = page.getByTestId('cmp-edit-pop'); await expect(pop.getByTestId('cmp-template-new')).toBeVisible(); await pop.getByTestId('cmp-template').selectOption({ label: 'led_offer (en)' }); await expect(pop.getByTestId('cmp-message')).toHaveText(/LED panels are 8% off/); await page.getByTestId('cmp-edit-save').click(); await toast(page, 'Campaign saved')
  await page.getByTestId('cmp-schedule').click(); await page.getByTestId('cmp-at').fill(`${day(1)}T10:30`); await shot(page, 'send-later'); await page.getByTestId('cmp-ask-yes').click(); await toast(page, 'Scheduled'); await expect(page.getByTestId('cmp-state')).toContainText('10:30'); await expect(page.getByTestId('cmp-send')).toHaveCount(0)
  await page.getByTestId('cmp-stop').click(); await page.getByTestId('cmp-ask-yes').click(); await toast(page, 'Stopped'); expect(meta.sent.length).toBe(0)
  const c = await post('/campaigns', { name: `WA now ${T}`, channel: 'WhatsApp', start: day(0), end: day(10), budget: 0, stages: ['Customer'], cities: [CITY], message: 'As the template', subject: '', templateId: (await get('/crm-templates')).rows.find((x: R) => x.waName === 'led_offer').id, segment: {} })
  await open(page, 'crm/campaigns'); await page.getByRole('row', { name: new RegExp(`WA now ${T}`) }).click(); await page.getByTestId('cmp-send').click(); await page.getByTestId('cmp-ask-yes').click(); await expect(page.getByTestId('cmp-n-sent')).toContainText('1', { timeout: 40_000 })
  const m = meta.sent[0]!, h = hook(PHONE, { statuses: [{ id: m.id, status: 'read', timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: m.to }] }); await api.post('/api/public/whatsapp', { headers: h.headers, data: h.body })
  await page.reload(); await page.getByRole('row', { name: new RegExp(`WA now ${T}`) }).click(); await expect(page.getByTestId('cmp-n-read')).toContainText('1'); await shot(page, 'whatsapp-campaign-read'); expect(c.id).toBeTruthy()
})

test('the customer answers: the bell, Conversations, the answer, and the same thread on the customer and the deal', async ({ page }) => {
  await wrote(mobile(3).slice(1), 'How much for 40 panels?'); await wrote(`97155${T}99`, `Do you sell cable ${T}?`)
  await signIn(page, 'aisha'); await page.getByTestId('notif-btn').click(); await shot(page, 'bell-customer-wrote'); await page.getByText(/40 panels/).first().click()
  await expect(page.getByTestId('conv-thread')).toContainText(`Palm Fitout ${T}`); await expect(page.getByTestId('conv-thread')).toContainText('How much for 40 panels?'); await expect(page.getByTestId('conv-handled')).toBeVisible(); await shot(page, 'conversations')
  await page.getByTestId('conv-write').click(); await expect(page.getByTestId('msg-channel')).toHaveValue('WhatsApp'); await expect(page.getByTestId('msg-person').first()).toContainText('Omar Bad'); await expect(page.getByTestId('msg-why')).toHaveCount(0) // within a day of their message: own words
  await page.getByTestId('msg-quote').selectOption({ label: quote.docNo }); await page.getByTestId('msg-body').fill('Dear {contact}, 95 each. The quotation is on its way.'); await shot(page, 'answer-with-quotation'); await page.getByTestId('msg-send').click(); await toast(page, 'Sent')
  expect(meta.sent.at(-1)!.text!.body).toBe('Dear Omar Bad, 95 each. The quotation is on its way.'); await expect(page.getByTestId('conv-handled')).toHaveCount(0); await expect(page.getByTestId('conv-thread').getByTestId('msg-out').first()).toContainText(quote.docNo)
  // the same thread on the deal and the customer; the quotation opens from it
  await open(page, 'crm/pipeline'); await page.getByText(`Palm lobby ${T}`).first().click(); await expect(page.getByTestId('msgs-deal')).toContainText('95 each'); await page.getByTestId('msgs-deal').scrollIntoViewIfNeeded(); await shot(page, 'deal-messages'); await page.getByTestId('msgs-deal').getByRole('button', { name: quote.docNo }).click(); await expect(page.locator('.drawer').last()).toContainText(quote.docNo)
  // a number nobody knows
  await open(page, 'crm/conversations'); await convOf(page, `cable ${T}`); await page.getByTestId('conv-link').click(); await expect(page.getByTestId('conv-who-save')).toBeDisabled(); await page.getByTestId('conv-who-kind').selectOption('lead'); await page.getByTestId('conv-who-id').selectOption(lead.id); await shot(page, 'who-is-this-number'); await page.getByTestId('conv-who-save').click(); await toast(page, 'on its record')
  await page.getByTestId('conv-search').fill(''); await expect(page.getByTestId('conv-thread')).toContainText(`Bilal Cafe ${T}`); await page.getByTestId('conv-handled').click(); await toast(page, 'Marked as answered'); await expect(page.getByTestId('conv-handled')).toHaveCount(0)
  await page.getByTestId('conv-waiting').click(); await expect(page.getByTestId('conv-list')).not.toContainText(T)
})

test('an email to a new contact made from the form; one to an address that is refused can be tried again', async ({ page }) => {
  await signIn(page, 'aisha'); await open(page, 'crm/conversations'); await convOf(page, `Palm Fitout ${T}`); await page.getByTestId('conv-write').click()
  await page.getByTestId('msg-channel').selectOption('Email'); await page.getByTestId('msg-subject').fill('Kept while adding'); await page.getByTestId('msg-body').fill('Dear {contact}, welcome.')
  await page.getByTestId('msg-person').selectOption('__new__')
  await page.getByTestId('con-name').fill(`Lina ${T}`); await page.getByTestId('con-email').fill(`rejectlina${T}@palm.example`); await page.getByTestId('con-save').click(); await expect(page.getByTestId('msg-body')).toHaveText('Dear {contact}, welcome.'); await expect(page.getByTestId('msg-send')).toBeEnabled(); await shot(page, 'new-contact-from-the-message')
  await page.getByTestId('msg-send').click(); await toast(page, 'It was refused'); await expect(page.getByTestId('msg-retry')).toBeVisible(); await shot(page, 'email-refused')
})

test('Finance reads but does not write; warehouse and HR have no CRM', async ({ page }) => {
  await signIn(page, 'arjun'); await open(page, 'crm/conversations'); await convOf(page, `Palm Fitout ${T}`); await expect(page.getByTestId('conv-thread')).toContainText('95 each'); for (const b of ['conv-write', 'conv-note', 'conv-handled']) await expect(page.getByTestId(b)).toHaveCount(0); await shot(page, 'finance-reads-only')
  await open(page, 'crm/campaigns'); await page.getByRole('row', { name: new RegExp(`WA offer ${T}`) }).click(); for (const b of ['cmp-new', 'cmp-send', 'cmp-schedule', 'cmp-edit']) await expect(page.getByTestId(b)).toHaveCount(0)
  for (const who of ['yousuf', 'mariam']) { await signIn(page, who); await open(page, 'crm/conversations'); await expect(page.getByTestId('conv-page')).toHaveCount(0); for (const u of ['/conversations', `/messages?kind=customer&id=${cust.id}`, '/crm-templates']) expect((await page.request.get(`/api${u}`)).status(), `${who} ${u}`).toBe(403) }
})

test('Arabic and a phone', async ({ page }) => {
  await signIn(page, 'aisha'); await page.evaluate(() => { const k = Object.keys(localStorage).find(x => x.endsWith('qanat.prefs')) ?? 'qanat.prefs'; localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k) ?? '{}'), lang: 'ar' })) })
  await open(page, 'crm/conversations'); await expect(page.locator('html')).toHaveAttribute('dir', 'rtl'); await convOf(page, `Palm Fitout ${T}`); await expect(page.getByTestId('conv-thread')).toContainText('فشلت'); await shot(page, 'conversations-arabic')
  await page.getByTestId('conv-write').click(); await shot(page, 'write-arabic'); await open(page, 'crm/campaigns'); await page.getByRole('row', { name: new RegExp(`LED offer ${T}`) }).click(); await shot(page, 'campaign-arabic', true)
  await page.evaluate(() => { const k = Object.keys(localStorage).find(x => x.endsWith('qanat.prefs')) ?? 'qanat.prefs'; localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k) ?? '{}'), lang: 'en' })) })
  await page.setViewportSize({ width: 390, height: 800 }); await open(page, 'crm/conversations'); await page.getByTestId('conv-search').fill(`Palm Fitout ${T}`); await expect(page.getByTestId('conv-row')).toHaveCount(1); await shot(page, 'phone-list'); await page.getByTestId('conv-row').click(); await expect(page.getByTestId('conv-list')).toBeHidden(); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1); await shot(page, 'phone-thread')
  await page.getByRole('button', { name: 'Back to the list' }).click(); await expect(page.getByTestId('conv-list')).toBeVisible()
})
