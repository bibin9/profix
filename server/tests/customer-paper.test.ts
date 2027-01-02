import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* 25 Dec: how customer documents look is kept for the company (only someone with the settings right changes it), and a
   customer needs the details its documents print: on the form, and before a document goes out by email or WhatsApp. */
let app: FastifyInstance, teardown: () => Promise<void>, owner: Awaited<ReturnType<typeof setup>>['owner']
let OWN = '', WH = '', SAL = '', FIN = ''
before(async () => {
  ({ app, teardown, owner } = await setup())
  const c = await Promise.all(['layla', 'yousuf', 'aisha', 'arjun'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; WH = c[1]!; SAL = c[2]!; FIN = c[3]!
})
after(async () => teardown?.())
type R = { statusCode: number; body: string; json: () => any }
const req = (method: 'GET' | 'PUT' | 'POST', url: string, cookie: string, payload?: object) => app.inject({ method, url, payload, headers: { cookie } }) as unknown as Promise<R>
const ok = async (r: Promise<R>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() }
const fails = async (r: Promise<R>, code: number, text?: RegExp) => { const x = await r; assert.equal(x.statusCode, code, x.body); if (text) assert.match(x.json().message ?? x.body, text) }
const PAPER = { look: 'band', accent: '#1f3a5f', arabic: false, hide: ['words'], hideCols: ['tax-invoice:no'], message: 'Pay by transfer.', ageing: [15, 45] }

test('the owner saves the design for everyone; others cannot; a wrong one is refused; other settings keep it', async () => {
  await ok(req('PUT', '/api/company/paper', OWN, PAPER))
  for (const c of [WH, SAL, FIN]) { assert.deepEqual((await ok(req('GET', '/api/company', c))).features.paper, PAPER); await fails(req('PUT', '/api/company/paper', c, PAPER), 403) }
  for (const bad of [{ look: 'neon' }, { accent: 'red;}' }, { ageing: [] }, { ageing: [30, 30] }, { ageing: [60, 30] }, { ageing: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] }, { ageing: [30, 3651] }, { ageing: [10.5] }, { hide: ['<b>'] }]) await fails(req('PUT', '/api/company/paper', OWN, { ...PAPER, ...bad }), 400)
  await ok(req('PUT', '/api/company/features', OWN, { industries: ['trading'], hiddenPages: [], hiddenModules: [], edition: 'business' }))
  await ok(req('PUT', '/api/company/theme', OWN, { theme: 'plum' }))
  assert.deepEqual((await ok(req('GET', '/api/company', OWN))).features.paper, PAPER)
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM audit_log WHERE company_id='marwa' AND entity='company_paper'`)).rows[0].n, 1)
})

test('the owner chooses what document files are called; everyone reads it, others cannot change it, and a name without the number is refused', async () => {
  const N = { parts: ['party', 'no', 'date'], sep: '_' }, URL = '/api/company/file-naming'
  await ok(req('PUT', URL, OWN, N))
  for (const c of [WH, SAL, FIN]) { assert.deepEqual((await ok(req('GET', '/api/company', c))).features.fileNaming, N); await fails(req('PUT', URL, c, N), 403) }
  await fails(req('PUT', URL, OWN, { parts: ['party'], sep: '_' }), 400, /number must stay/)
  for (const bad of [{ parts: [], sep: '_' }, { parts: ['no', 'no'], sep: '_' }, { parts: ['no', 'trn'], sep: '_' }, { parts: ['no'], sep: '/' }, { parts: ['no'] }, { ...N, more: 1 }]) await fails(req('PUT', URL, OWN, bad), 400)
  assert.deepEqual((await ok(req('GET', '/api/company', OWN))).features.paper, PAPER)
  assert.equal((await owner.query(`SELECT count(*)::int AS n FROM audit_log WHERE company_id='marwa' AND entity='company_file_naming'`)).rows[0].n, 1)
})

const base = { name: 'Rule Trading LLC', phone: '0501234567', city: 'Dubai', vatStatus: 'unregistered', tradeLicenceNo: 'TL-77', tradeLicenceExpiry: '2099-06-30' }
test('the document types that print item pictures are kept with the design, each once; a wrong list is refused', async () => {
  await ok(req('PUT', '/api/company/paper', OWN, { ...PAPER, pictures: ['quotation', 'proforma', 'quotation'] }))
  assert.deepEqual((await ok(req('GET', '/api/company', SAL))).features.paper.pictures, ['quotation', 'proforma'])
  await ok(req('PUT', '/api/company/paper', OWN, { ...PAPER, pictures: [] })); assert.deepEqual((await ok(req('GET', '/api/company', SAL))).features.paper.pictures, [])
  for (const pictures of ['quotation', ['<b>'], [1]]) await fails(req('PUT', '/api/company/paper', OWN, { ...PAPER, pictures }), 400)
  await ok(req('PUT', '/api/company/paper', OWN, PAPER))
})

test('the form: a customer company gives a contact person, email and address; an individual no contact person; a supplier as before', async () => {
  await fails(req('POST', '/api/customers', SAL, base), 400, /Contact person, Email, Address line 1/)
  await ok(req('POST', '/api/customers', SAL, { ...base, contact: 'Rana', email: 'rana@rule.example', address: 'Shop 1' }))
  await fails(req('POST', '/api/customers', SAL, { name: 'Huda Noor', partyType: 'individual', title: 'Ms', firstName: 'Huda', lastName: 'Noor', phone: '0501234568', city: 'Dubai', vatStatus: 'unregistered' }), 400, /fields: Email, Address line 1\.$/)
  await ok(req('POST', '/api/suppliers', OWN, { ...base, name: 'Rule Supplies LLC', tradeLicenceNo: 'TL-78' }))
})

test('26 Dec: a document or statement to a customer with details missing is sent all the same, by email and WhatsApp', async () => {
  const c = await ok(req('POST', '/api/customers', SAL, { name: 'Import Only Co', creditDays: 30 }))
  const pdf = Buffer.from('%PDF-1.4\n' + 'x'.repeat(200)).toString('base64')
  const mail = (docId: string, docType = 'statement') => ({ docType, docId, to: 'a@b.example', cc: '', subject: 'S', body: 'B', filename: 's.pdf', pdf })
  await fails(req('POST', '/api/mail/send', FIN, mail(c.id)), 400, /Email sending is not set up/)
  await ok(req('POST', '/api/documents/whatsapp', FIN, { docType: 'statement', docId: c.id, to: '0501112233', how: 'opened', text: 'Hi' }))
  await owner.query(`UPDATE party SET contact='' WHERE company_id='marwa' AND id='s2'`)
  await fails(req('POST', '/api/mail/send', FIN, mail('s2')), 400, /Email sending is not set up/)
})

test('2 Jan: where the address, phone, email and QR code stand is kept for everyone; anything unknown is refused', async () => {
  const contact = { address: 'left', phone: 'side', email: 'off', qr: 'right', code: { opens: 'whatsapp', to: '+971 50 123 4567', words: 'Chat with us' } }
  await ok(req('PUT', '/api/company/paper', OWN, { ...PAPER, contact })); assert.deepEqual((await ok(req('GET', '/api/company', SAL))).features.paper.contact, contact)
  for (const bad of [{ ...contact, phone: 'middle' }, { ...contact, x: 1 }, { ...contact, code: { ...contact.code, opens: 'script' } }, { ...contact, code: { ...contact.code, words: 'x'.repeat(61) } }, 'top']) await fails(req('PUT', '/api/company/paper', OWN, { ...PAPER, contact: bad }), 400)
  await fails(req('PUT', '/api/company/paper', FIN, { ...PAPER, contact }), 403); await ok(req('PUT', '/api/company/paper', OWN, PAPER))
})
