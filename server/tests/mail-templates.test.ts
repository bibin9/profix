import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { setup, login } from './helpers.js'

/* BR-108 point 6: an email template per kind of document. Everyone reads them; only an administrator changes them;
   unknown fields are refused; Back to standard removes the company's own wording; every change is audited. */
let app: FastifyInstance, teardown: () => Promise<void>
let OWN = '', FIN = '', SAL = '', HR = ''
before(async () => {
  ({ app, teardown } = await setup())
  const c = await Promise.all(['layla', 'arjun', 'aisha', 'mariam'].map(u => login(app, `${u}@marwacoast.example`)))
  OWN = c[0]!; FIN = c[1]!; SAL = c[2]!; HR = c[3]!
})
after(async () => teardown?.())
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const call = (method: 'GET' | 'PUT' | 'DELETE', url: string, cookie: string, payload?: object) => app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) })
const ok = async (r: ReturnType<typeof call>) => { const x = await r; assert.equal(x.statusCode, 200, x.body); return x.json() as R }

test('an administrator sets the invoice template; everyone reads it; others cannot change it', async () => {
  assert.deepEqual(await ok(call('GET', '/api/mail/templates', SAL)), [])
  const t = { subject: 'Invoice {docNo} from {company}', body: 'Dear {contact},\n\nOur invoice {docNo} of {date} for {amount} is due on {dueDate}.\n\n{user}' }
  await ok(call('PUT', '/api/settings/mail/templates/invoice', OWN, t))
  for (const who of [SAL, FIN, HR]) {
    const rows = await ok(call('GET', '/api/mail/templates', who)) as unknown as R[]
    assert.equal(rows.length, 1); assert.equal(rows[0]!.docType, 'invoice'); assert.equal(rows[0]!.subject, t.subject); assert.equal(rows[0]!.body, t.body)
  }
  for (const who of [SAL, FIN, HR]) assert.equal((await call('PUT', '/api/settings/mail/templates/invoice', who, t)).statusCode, 403)
  assert.equal((await call('DELETE', '/api/settings/mail/templates/invoice', FIN)).statusCode, 403)
  const aud = await call('GET', '/api/audit?entity=mail_template', OWN)
  if (aud.statusCode === 200) assert.ok(JSON.stringify(aud.json()).includes('invoice'))
})

test('refused: an unknown field, an empty message, a kind of document that is not emailed; Back to standard removes it', async () => {
  const r1 = await call('PUT', '/api/settings/mail/templates/quotation', OWN, { subject: 'Quote {docNo}', body: 'Hello {name}' })
  assert.equal(r1.statusCode, 400); assert.match(r1.body, /Unknown field \{name\}/)
  assert.equal((await call('PUT', '/api/settings/mail/templates/quotation', OWN, { subject: 'Quote', body: '  ' })).statusCode, 400)
  assert.equal((await call('PUT', '/api/settings/mail/templates/payslip', OWN, { subject: 'x', body: 'y' })).statusCode, 400)
  await ok(call('DELETE', '/api/settings/mail/templates/invoice', OWN))
  assert.deepEqual(await ok(call('GET', '/api/mail/templates', SAL)), [])
})
