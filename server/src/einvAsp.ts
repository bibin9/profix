import { createHash } from 'node:crypto'
import { z } from 'zod'
import { checkPintAe } from './pintCheck.js'
import { call, NoAnswer, type Reply } from './aspHttp.js'

/* Report step 3B (21 Dec): one connection layer for every Accredited Service Provider. Each ASP plugs in behind this
   interface, so the ASP can be changed without touching invoices. A connector never decides a document is accepted on
   its own: only the ASP's answer does.

   Two connectors exist:
   - test: never leaves PROfixs. It checks the XML as an ASP would, gives a reference and answers status checks, brings sample
     supplier e-invoices, and every status it gives is stored as a test.
   - http (25 Dec): a provider's own web API, described in Setup: its address, how it signs in, and where its answers keep the
     reference, the status and the reason. Most providers need no code. One that works differently (a signed upload, a file
     drop) gets a connector of its own here, with the same five calls, and nothing else changes. */

export interface SubmitDoc { kind: 'invoice' | 'credit-note'; number: string; uuid: string; xml: string }
export type Answer =
  | { status: 'sent'; ref: string }
  | { status: 'accepted'; ref: string }
  | { status: 'rejected'; ref?: string; reason: string }
/** 'unknown': the ASP does not have the document, so it never arrived and can be sent */
export type StatusAnswer = Answer | { status: 'unknown' }
/** What a connector works with: the key opened, and how to reach the provider */
export interface Conn { key: string; config: ProviderConfig }
export interface AspConnector {
  id: string
  name: string
  /** true: nothing leaves PROfixs, and every status is marked as a test */
  test: boolean
  /** checks the key works; the message says why when it does not */
  check(c: Conn): Promise<{ ok: boolean; message: string }>
  /** hands one document to the ASP: 'sent' (taken, not yet decided), or its decision when it gives one at once.
      Throws when there was no usable answer: the document is then tried again. */
  submit(c: Conn, doc: SubmitDoc): Promise<Answer>
  /** asks the ASP where a document stands, by its reference, or by its e-invoice ID when no reference came back */
  status(c: Conn, doc: SubmitDoc & { ref: string }): Promise<StatusAnswer>
  /** the suppliers' e-invoices waiting at the ASP; the XML comes along, or is asked for one by one */
  inbox(c: Conn, samples: () => Promise<{ id: string; xml: string }[]>): Promise<{ id: string; xml?: string }[]>
  fetchOne(c: Conn, id: string): Promise<string>
  /** tells the ASP that PROfixs has it */
  taken(c: Conn, id: string): Promise<void>
}

/** The test connection's own rule for its rejection: a Peppol ID typed by hand on the customer that is not the one the
    TRN gives (in the UAE, scheme 0235 and the 10-digit TIN). A real ASP rejects that too, because the Peppol directory
    has no participant under the typed ID. */
const buyerId = (xml: string) => /<cac:AccountingCustomerParty>[\s\S]*?<cbc:EndpointID schemeID="([^"]+)">([^<]+)<\/cbc:EndpointID>[\s\S]*?<cbc:CompanyID>(\d{15})<\/cbc:CompanyID>/.exec(xml)
const testRef = (uuid: string) => `TEST-${uuid.replace(/-/g, '').slice(0, 10).toUpperCase()}`

/** A test key with "offline" in it stands in for a provider that does not answer, so that trying again can be tried out. */
const offline = (key: string) => { if (/offline/i.test(key)) throw new NoAnswer('The test connection is set not to answer (its key has "offline" in it).') }

export const testConnector: AspConnector = {
  id: 'test', name: 'Test connection', test: true,
  async check({ key }) {
    return key.trim().length >= 12
      ? { ok: true, message: 'The test connection answered. Nothing leaves PROfixs on it.' }
      : { ok: false, message: 'The test connection takes any key of 12 characters or more.' }
  },
  async submit({ key }, doc) {
    offline(key)
    const problems = checkPintAe(doc.xml)
    if (problems.length) return { status: 'rejected', reason: `The XML failed the PINT AE check: ${problems[0]!.field}: ${problems[0]!.message}` }
    return { status: 'sent', ref: testRef(doc.uuid) }
  },
  async status({ key }, doc) {
    offline(key)
    if (!doc.ref) return { status: 'unknown' }
    const m = buyerId(doc.xml)
    if (m && m[1] === '0235' && m[2] !== '9900000098' && m[2] !== m[3]!.slice(0, 10))
      return { status: 'rejected', ref: doc.ref, reason: `The buyer's Peppol ID 0235:${m[2]} is not in the Peppol directory. In the UAE it is the first 10 digits of the TRN (0235:${m[3]!.slice(0, 10)}).` }
    return { status: 'accepted', ref: doc.ref }
  },
  async inbox({ key }, samples) { offline(key); return samples() },
  async fetchOne() { throw new NoAnswer('The test connection has no such document.') },
  async taken() { /* nothing to tell */ },
}


/* ---------------- a provider's own web API ---------------- */

const path = (what: string) => z.string().trim().max(200).refine(v => !v || (v.startsWith('/') && !v.startsWith('//') && !/[\s\\#]|\.\./.test(v)), `${what} starts with / and has no spaces.`)
const field = z.string().trim().max(80).regex(/^[\w.$-]*$/, 'A field is letters, digits, dots, dashes and underscores, such as data.id.')
const words = z.string().trim().max(300)
/** How to reach a provider. Never a key or a password. {ref} is the provider's reference, {uuid} the e-invoice ID, {id} a received document. */
export const ProviderConfigZ = z.object({
  baseUrl: z.string().trim().max(300).default(''),
  /** bearer: Authorization: Bearer KEY. header: KEY in a header of its own. basic and oauth: the key is "id:secret". */
  auth: z.enum(['bearer', 'header', 'basic', 'oauth']).default('bearer'),
  headerName: z.string().trim().max(60).regex(/^[A-Za-z0-9-]*$/, 'A header name is letters, digits and dashes.').default('X-Api-Key'),
  tokenUrl: z.string().trim().max(300).default(''),
  checkPath: path('The test path').default('/account'),
  submitPath: path('The send path').default('/documents'),
  /** xml: the XML itself is the request. json: {uuid, number, type, <xmlField>: the XML}, in base64 or as text */
  submitAs: z.enum(['json-base64', 'json', 'xml']).default('json-base64'),
  xmlField: field.default('xml'),
  statusPath: path('The status path').default('/documents/{ref}'),
  refField: field.default('id'),
  statusField: field.default('status'),
  reasonField: field.default('reason'),
  acceptedWords: words.default('accepted, delivered, reported, cleared, AP'),
  rejectedWords: words.default('rejected, failed, invalid, error, RE'),
  /** some networks refuse a corrected document under the ID that was rejected */
  newIdAfterRejection: z.boolean().default(true),
  inboxPath: path('The received path').default('/inbox'),
  inboxField: field.default('items'),
  inboxIdField: field.default('id'),
  inboxDocPath: path('The received document path').default('/inbox/{id}'),
  inboxXmlField: field.default('xml'),
  inboxTakenPath: path('The received confirmation path').default('/inbox/{id}/received'),
})
export type ProviderConfig = z.infer<typeof ProviderConfigZ>
export const configOf = (raw: unknown): ProviderConfig => { const r = ProviderConfigZ.safeParse(raw ?? {}); return r.success ? r.data : ProviderConfigZ.parse({}) }

const at = (o: unknown, where: string): unknown => where ? where.split('.').reduce<unknown>((x, k) => x !== null && typeof x === 'object' && Object.hasOwn(x, k) ? (x as Record<string, unknown>)[k] : undefined, o) : o
/** A value of an answer in words: a list, or objects with a message in them, are joined. */
function inWords(v: unknown, depth = 0): string {
  if (v === null || v === undefined || typeof v === 'boolean') return ''
  if (typeof v === 'string' || typeof v === 'number') return String(v).trim()
  if (depth > 3) return ''
  if (Array.isArray(v)) return v.slice(0, 10).map(x => inWords(x, depth + 1)).filter(Boolean).join('; ')
  const o = v as Record<string, unknown>
  const own = ['code', 'field', 'message', 'description', 'detail', 'reason', 'title'].map(k => inWords(o[k], depth + 1)).filter(Boolean)
  return own.length ? own.join(': ') : Object.values(o).slice(0, 10).map(x => inWords(x, depth + 1)).filter(Boolean).join('; ')
}
const json = (r: Reply): unknown => { try { return JSON.parse(r.text) } catch { return null } }
const listed = (list: string, word: string) => !!word && list.split(',').some(w => w.trim().toLowerCase() === word.toLowerCase())
const fill = (p: string, v: Record<string, string>) => p.replace(/\{(\w+)\}/g, (_m, k: string) => encodeURIComponent(v[k] ?? ''))
const urlOf = (c: Conn, p: string) => {
  const base = c.config.baseUrl.replace(/\/+$/, ''), u = `${base}${p}`
  // the key goes with every call, so a path can never lead to another host
  if (new URL(u).origin !== new URL(base).origin) throw new NoAnswer('This path leads away from the provider\'s address.')
  return u
}
const cut = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 600)
/** The reason in an answer: where the setup says, else where providers usually put it. */
const reasonIn = (c: Conn, body: unknown) => cut(inWords(at(body, c.config.reasonField || '-')) || ['errors', 'message', 'error', 'detail', 'reason'].map(k => inWords(at(body, k))).find(Boolean) || '')

/** Tokens of providers that give one for an ID and a secret, until shortly before they end. In memory only. */
const tokens = new Map<string, { token: string; until: number }>()
async function headers(c: Conn): Promise<Record<string, string>> {
  const { auth, headerName, tokenUrl } = c.config
  if (auth === 'bearer') return { Authorization: `Bearer ${c.key}` }
  if (auth === 'header') return { [headerName || 'X-Api-Key']: c.key }
  if (auth === 'basic') return { Authorization: `Basic ${Buffer.from(c.key).toString('base64')}` }
  const k = createHash('sha256').update(`${tokenUrl}|${c.key}`).digest('hex'), had = tokens.get(k)
  if (had && had.until > Date.now()) return { Authorization: `Bearer ${had.token}` }
  const cutAt = c.key.indexOf(':')
  const r = await call(tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: c.key.slice(0, cutAt), client_secret: c.key.slice(cutAt + 1) }).toString() })
  const b = json(r) as { access_token?: unknown; expires_in?: unknown } | null
  if (r.status < 200 || r.status > 299 || typeof b?.access_token !== 'string') throw new NoAnswer(`The provider did not give a sign-in token (${r.status}). Check the client ID and secret.`)
  if (tokens.size > 500) tokens.clear()
  tokens.set(k, { token: b.access_token, until: Date.now() + (Math.max(60, Number(b.expires_in) || 300) - 30) * 1000 })
  return { Authorization: `Bearer ${b.access_token}` }
}
async function ask(c: Conn, method: 'GET' | 'POST', p: string, body?: { type: string; text: string }, extra: Record<string, string> = {}): Promise<Reply> {
  const go = async () => call(urlOf(c, p), { method, headers: { ...await headers(c), ...(body ? { 'Content-Type': body.type } : {}), ...extra }, ...(body ? { body: body.text } : {}) })
  let r = await go()
  // a token taken back early: once more with a new one
  if (r.status === 401 && c.config.auth === 'oauth') { tokens.clear(); r = await go() }
  if (r.status === 401 || r.status === 403) throw new NoAnswer(`The provider did not accept the key (${r.status}). Check it in Setup.`)
  if (r.status >= 300 && r.status < 400) throw new NoAnswer(`The provider's address has moved (${r.status}). Enter the new one in Setup.`)
  if (r.status === 429) throw new NoAnswer('The provider is receiving too many requests at the moment (429).')
  if (r.status >= 500 || r.status < 200) throw new NoAnswer(`The provider has a problem at the moment (${r.status}).`)
  return r
}
const good = (r: Reply) => r.status >= 200 && r.status < 300

/** An answer read as the setup says. A word it does not know is not a decision. */
function decided(c: Conn, body: unknown, ref: string): Answer {
  const word = inWords(at(body, c.config.statusField))
  if (listed(c.config.rejectedWords, word)) return { status: 'rejected', ref, reason: reasonIn(c, body) || `The provider answered "${cut(word)}" without a reason.` }
  if (listed(c.config.acceptedWords, word)) return { status: 'accepted', ref }
  return { status: 'sent', ref }
}

/** The XML inside an answer: the answer itself, or a field of it, as text or in base64. */
function xmlIn(text: string, where: string): string | null {
  const plain = (s: string) => s.trimStart().replace(/^\uFEFF/, '').startsWith('<') ? s.trimStart().replace(/^\uFEFF/, '') : null
  const own = plain(text)
  if (own) return own
  let v: unknown
  try { v = at(JSON.parse(text), where) } catch { return null }
  return typeof v === 'string' ? plain(v) ?? plain(Buffer.from(v, 'base64').toString('utf8')) : null
}

export const httpConnector: AspConnector = {
  id: 'http', name: 'Your provider', test: false,
  async check(c) {
    try {
      const r = await ask(c, 'GET', c.config.checkPath || '/')
      return good(r) ? { ok: true, message: 'The provider answered and took the key.' } : { ok: false, message: `The provider answered ${r.status} on the test path. Check the address and the path.` }
    } catch (e) { return { ok: false, message: (e as Error).message } }
  },
  async submit(c, doc) {
    const { submitAs, xmlField } = c.config
    const body = submitAs === 'xml' ? { type: 'application/xml; charset=utf-8', text: doc.xml }
      : { type: 'application/json; charset=utf-8', text: JSON.stringify({ uuid: doc.uuid, number: doc.number, type: doc.kind, [xmlField || 'xml']: submitAs === 'json' ? doc.xml : Buffer.from(doc.xml).toString('base64') }) }
    // the same document sent twice carries the same key, so a provider that knows the header takes it once
    const r = await ask(c, 'POST', c.config.submitPath, body, { 'Idempotency-Key': doc.uuid })
    const b = json(r), ref = inWords(at(b, c.config.refField || '-')).slice(0, 200) || doc.uuid
    if (good(r)) return decided(c, b, ref)
    // 409: it has this document already, so the first send did arrive
    if (r.status === 409) return { status: 'sent', ref }
    if (r.status === 400 || r.status === 422) return { status: 'rejected', reason: reasonIn(c, b) || cut(r.text) || `The provider refused the document (${r.status}).` }
    throw new NoAnswer(`The provider answered ${r.status} when the document was sent. Check the address and the send path.`)
  },
  async status(c, doc) {
    if (!doc.ref && c.config.statusPath.includes('{ref}')) return { status: 'unknown' }
    const r = await ask(c, 'GET', fill(c.config.statusPath, { ref: doc.ref, uuid: doc.uuid }))
    if (r.status === 404) return { status: 'unknown' }
    if (!good(r)) throw new NoAnswer(`The provider answered ${r.status} to the status check.`)
    return decided(c, json(r), doc.ref || doc.uuid)
  },
  async inbox(c) {
    const r = await ask(c, 'GET', c.config.inboxPath)
    if (r.status === 404 || !good(r)) throw new NoAnswer(`The provider answered ${r.status} when asked for received e-invoices. Check the received path.`)
    const b = json(r), list = Array.isArray(b) ? b : at(b, c.config.inboxField)
    if (!Array.isArray(list)) throw new NoAnswer('The provider\'s list of received e-invoices could not be read. Check its field in Setup.')
    return list.flatMap(x => {
      const id = inWords(at(x, c.config.inboxIdField)).slice(0, 200), xml = at(x, c.config.inboxXmlField)
      return id ? [{ id, ...(typeof xml === 'string' && xml ? { xml: xmlIn(JSON.stringify({ x: xml }), 'x') ?? xml } : {}) }] : []
    })
  },
  async fetchOne(c, id) {
    const r = await ask(c, 'GET', fill(c.config.inboxDocPath, { id }))
    if (!good(r)) throw new NoAnswer(`A received e-invoice could not be fetched (${r.status}).`)
    const xml = xmlIn(r.text, c.config.inboxXmlField), raw = at(json(r), c.config.inboxXmlField || '-')
    if (xml) return xml
    // something is there but it is no XML: kept as it came, and shown as one that cannot be read. Nothing there: the setup is wrong, so it stays at the provider
    if (typeof raw === 'string' && raw) return raw
    throw new NoAnswer('A received e-invoice came without its XML. Check the XML field in Setup.')
  },
  async taken(c, id) { if (c.config.inboxTakenPath) await ask(c, 'POST', fill(c.config.inboxTakenPath, { id }), { type: 'application/json', text: '{}' }) },
}

export const CONNECTORS: Record<string, AspConnector> = { test: testConnector, http: httpConnector }
export const connectorOf = (provider: string | null | undefined): AspConnector | null => (provider && Object.hasOwn(CONNECTORS, provider) && CONNECTORS[provider]) || null
