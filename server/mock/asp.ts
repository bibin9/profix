import * as http from 'node:http'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'

/* A stand-in for an e-invoicing provider (25 Dec), for the automated tests and for trying the connection on a development
   machine. It behaves like a provider's web API: it checks the key, takes documents, answers "submitted" and decides when it is
   asked, and hands over suppliers' e-invoices until they are confirmed. How it answers can be changed while it runs, through
   POST /_control { mode, ... }.  Run it alone with `npm run mock-asp` (port 4199, key "mock-key-1234"). It is no part of the
   app: nothing in src/ uses it. */
export interface MockDoc { ref: string; uuid: string; number: string; type: string; xml: string; status: string; reason?: unknown; asked: number }
export interface MockState {
  /** down: 503 to everything. lose: takes the document, then drops the line. ok: works. */
  mode: 'ok' | 'down' | 'lose' | 'slow-down' | 'moved'
  key: string
  docs: MockDoc[]
  /** what a document becomes when asked about: accepted, or rejected with this reason */
  reject: string
  /** answers "submitted" this many times before it decides */
  waits: number
  inbox: { id: string; xml: string; taken: boolean }[]
  /** every call, newest last */
  calls: { method: string; path: string; auth: string; idempotency: string; body: string }[]
}

export async function startMockAsp(port = 0, key = 'mock-key-1234'): Promise<{ url: string; state: MockState; close: () => Promise<void> }> {
  const state: MockState = { mode: 'ok', key, docs: [], reject: '', waits: 0, inbox: [], calls: [] }
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', b => { body += b })
    req.on('end', () => {
      const path = (req.url ?? '').split('?')[0]!, auth = String(req.headers.authorization ?? req.headers['x-api-key'] ?? '')
      const say = (status: number, o: unknown, h: Record<string, string> = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...h }); res.end(JSON.stringify(o)) }
      if (path === '/_control') { if (req.method === 'POST') Object.assign(state, JSON.parse(body)); say(200, { ...state, calls: state.calls.length }); return }
      state.calls.push({ method: req.method!, path, auth, idempotency: String(req.headers['idempotency-key'] ?? ''), body })
      if (state.mode === 'down') { say(503, { message: 'Down for maintenance' }); return }
      if (state.mode === 'slow-down') { say(429, { message: 'Too many requests' }); return }
      if (state.mode === 'moved') { say(302, {}, { location: 'http://127.0.0.1:1/elsewhere' }); return }
      if (path === '/token') { const q = new URLSearchParams(body); say(q.get('client_secret') === state.key ? 200 : 401, q.get('client_secret') === state.key ? { access_token: `token-${state.key}`, expires_in: 3600 } : { error: 'invalid_client' }); return }
      if (![`Bearer ${state.key}`, `Bearer token-${state.key}`, state.key, `Basic ${Buffer.from(`me:${state.key}`).toString('base64')}`].includes(auth)) { say(401, { message: 'Unknown key' }); return }
      if (path === '/account') { say(200, { name: 'Test account' }); return }
      if (path === '/documents' && req.method === 'POST') {
        const raw = body.trimStart().startsWith('<'), j = raw ? { xml: Buffer.from(body).toString('base64') } : JSON.parse(body) as Record<string, string>
        const xml = Buffer.from(j.xml ?? '', 'base64').toString('utf8'), uuid = /<cbc:UUID>([^<]+)/.exec(xml)?.[1] ?? ''
        const had = state.docs.find(d => d.uuid === uuid)
        if (had) { say(409, { id: had.ref, message: 'This document was received before' }); return }
        if (!/<(Invoice|CreditNote)[ >]/.test(xml)) { say(422, { errors: [{ code: 'XML', message: 'This is not an invoice' }] }); return }
        const d: MockDoc = { ref: `ASP-${randomUUID().slice(0, 8)}`, uuid, number: /<cbc:ID>([^<]+)/.exec(xml)?.[1] ?? '', type: j.type ?? '', xml, status: 'submitted', asked: 0 }
        state.docs.push(d)
        if (state.mode === 'lose') { req.socket.destroy(); return }
        say(202, { id: d.ref, status: d.status })
        return
      }
      const one = /^\/documents\/([^/]+)$/.exec(path)
      if (one && req.method === 'GET') {
        const id = decodeURIComponent(one[1]!), d = state.docs.find(x => x.ref === id || x.uuid === id)
        if (!d) { say(404, { message: 'Not found' }); return }
        if (d.status === 'submitted' && d.asked++ >= state.waits) { d.status = state.reject ? 'rejected' : 'accepted'; if (state.reject) d.reason = [{ code: 'BR-AE-01', message: state.reject }] }
        say(200, { id: d.ref, status: d.status, ...(d.reason ? { reason: d.reason } : {}) })
        return
      }
      if (path === '/inbox') { say(200, { items: state.inbox.filter(x => !x.taken).map(x => ({ id: x.id })) }); return }
      const got = /^\/inbox\/([^/]+)(\/received)?$/.exec(path), item = got && state.inbox.find(x => x.id === decodeURIComponent(got[1]!))
      if (item && got[2] && req.method === 'POST') { item.taken = true; say(200, { ok: true }); return }
      if (item) { say(200, { id: item.id, xml: Buffer.from(item.xml).toString('base64') }); return }
      say(404, { message: 'Not found' })
    })
  })
  await new Promise<void>(done => server.listen(port, '127.0.0.1', done))
  const at = server.address() as { port: number }
  return { url: `http://127.0.0.1:${at.port}`, state, close: () => new Promise(done => { server.closeAllConnections(); server.close(() => done()) }) }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const m = await startMockAsp(Number(process.env.MOCK_ASP_PORT ?? 4199))
  console.log(`The stand-in provider listens on ${m.url} with the key ${m.state.key}`)
}
