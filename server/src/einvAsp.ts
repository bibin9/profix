import { checkPintAe } from './pintCheck.js'

/* Report step 3B (21 Dec): one connection layer for every Accredited Service Provider. Each ASP plugs in behind this
   interface, so the ASP can be changed without touching invoices. A connector never decides a document is accepted on
   its own: only the ASP's answer to a status check does. The document's e-invoice ID (UUID) is fixed, so a second send
   of the same document is the same document to the ASP.

   Only the test connection exists so far. It never leaves PROfix: it checks the XML as an ASP would, gives a reference,
   and answers status checks, and every status it gives is stored as a test. A real ASP (Wafeq, Flick Network,
   Complyance, ClearTax UAE) is added here once it is chosen and its sandbox key arrives. */

export interface SubmitDoc { kind: 'invoice' | 'credit-note'; number: string; uuid: string; xml: string }
export type Answer =
  | { status: 'sent'; ref: string }
  | { status: 'accepted'; ref: string }
  | { status: 'rejected'; ref?: string; reason: string }
export interface AspConnector {
  id: string
  name: string
  /** true: nothing leaves PROfix, and every status is marked as a test */
  test: boolean
  /** checks the key works; the message says why when it does not */
  check(key: string): Promise<{ ok: boolean; message: string }>
  /** hands one document to the ASP; the answer is 'sent' (taken, not yet decided) or 'rejected' */
  submit(key: string, doc: SubmitDoc): Promise<Answer>
  /** asks the ASP where a sent document stands */
  status(key: string, doc: SubmitDoc & { ref: string }): Promise<Answer>
}

/** The test connection's own rule for its rejection: a Peppol ID typed by hand on the customer that is not the one the
    TRN gives (in the UAE, scheme 0235 and the 10-digit TIN). A real ASP rejects that too, because the Peppol directory
    has no participant under the typed ID. */
const buyerId = (xml: string) => /<cac:AccountingCustomerParty>[\s\S]*?<cbc:EndpointID schemeID="([^"]+)">([^<]+)<\/cbc:EndpointID>[\s\S]*?<cbc:CompanyID>(\d{15})<\/cbc:CompanyID>/.exec(xml)
const testRef = (uuid: string) => `TEST-${uuid.replace(/-/g, '').slice(0, 10).toUpperCase()}`

export const testConnector: AspConnector = {
  id: 'test', name: 'Test connection', test: true,
  async check(key) {
    return key.trim().length >= 12
      ? { ok: true, message: 'The test connection answered. Nothing leaves PROfix on it.' }
      : { ok: false, message: 'The test connection takes any key of 12 characters or more.' }
  },
  async submit(_key, doc) {
    const problems = checkPintAe(doc.xml)
    if (problems.length) return { status: 'rejected', reason: `The XML failed the PINT AE check: ${problems[0]!.field}: ${problems[0]!.message}` }
    return { status: 'sent', ref: testRef(doc.uuid) }
  },
  async status(_key, doc) {
    const m = buyerId(doc.xml)
    if (m && m[1] === '0235' && m[2] !== '9900000098' && m[2] !== m[3]!.slice(0, 10))
      return { status: 'rejected', ref: doc.ref, reason: `The buyer's Peppol ID 0235:${m[2]} is not in the Peppol directory. In the UAE it is the first 10 digits of the TRN (0235:${m[3]!.slice(0, 10)}).` }
    return { status: 'accepted', ref: doc.ref }
  },
}

export const CONNECTORS: Record<string, AspConnector> = { test: testConnector }
export const connectorOf = (provider: string | null | undefined): AspConnector | null => (provider && CONNECTORS[provider]) || null
