import { requireCustomerDetails } from '../customerDetails.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { HttpError, badRequest, can, canBranch, docVisible, forbidden, notFound, type Principal } from '../access.js'
import { me } from '../app.js'
import { today } from '../stock.js'
import { WA_CAPTION, WaError, uploadPdf, waMobile, waNumber, waReady, waSettings, type WaFile, type WaTemplate } from '../whatsapp.js'
import { docValuesIn, fillDoc, queueMessages, sendMessages } from '../messages.js'
import { mayEmail } from './mail.js'
import { dueReminder, sendReminder } from './closing.js'

/*
 * WhatsApp on a document (findings 14 and 15 of the acceptance test, 25 Dec).
 * - GET /documents/whatsapp: whether the company's number is connected, who the document goes to, the templates Meta approved for
 *   this kind of document, and what was sent before with what became of it.
 * - POST /documents/whatsapp: an invoice, a quotation, a statement or a payment reminder with its PDF. how=send: from the
 *   company's number (a template Meta approved, or the person's own words within 24 hours of the customer's last message, which
 *   is Meta's rule). how=opened: it was opened in the user's own WhatsApp, and is noted on the document.
 *   A reminder is recorded in the same step, once the message was taken.
 * - POST /settings/whatsapp/test and GET /settings/whatsapp/messages: a test message, and what lately went out.
 * The same people who may email the document may send it here; a reminder is for those who record reminders.
 */
const TYPES = ['invoice', 'quotation', 'statement', 'reminder'] as const
type DocType = typeof TYPES[number]
const may = (p: Principal, t: DocType) => t === 'reminder' ? can(p, 'finance', 'post') : mayEmail(p, t)
const ENTITY = { invoice: 'sales_invoice', quotation: 'quotation', statement: 'party', reminder: 'party' } as const
const PER_HOUR = 60
const AT = (c: string) => `to_char(${c} AT TIME ZONE 'Asia/Dubai','YYYY-MM-DD HH24:MI')`
const SENT = `m.id, ${AT('COALESCE(m.sent_at, m.at)')} AS at, m.address AS "to", m.person, m.status, m.error, m.body, m.file->>'name' AS file, m.doc_type AS "docType", m.doc_no AS "docNo", (SELECT u.name FROM app_user u WHERE u.company_id=m.company_id AND u.id=m.created_by) AS by`

/** The document, when this person may open it, and the customer it is for. */
async function theDocument(tx: Tx, p: Principal, type: DocType, id: string): Promise<{ no: string; branchId: string | null; partyId: string }> {
  if (type === 'invoice' || type === 'quotation') {
    const r = (await tx.query<{ no: string; branchId: string; partyId: string }>(`SELECT doc_no AS no, branch_id AS "branchId", customer_id AS "partyId" FROM ${type === 'invoice' ? 'sales_invoice' : 'quotation'} WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0]
    if (!r || !canBranch(p, r.branchId) || (type === 'invoice' && !(await docVisible(tx, p, 'sales_invoice', id)))) throw notFound(type === 'invoice' ? 'Invoice' : 'Quotation')
    return r
  }
  const c = (await tx.query<{ name: string }>(`SELECT name FROM party WHERE company_id=$1 AND id=$2 AND kind='customer'`, [p.companyId, id])).rows[0]
  if (!c) throw notFound('Customer')
  return { no: c.name, branchId: null, partyId: id }
}
/** Who it goes to: the customer's own number, else the first contact with a mobile. */
async function whoFor(tx: Tx, companyId: string, partyId: string): Promise<{ name: string; to: string; contactId: string | null; party: string }> {
  const c = (await tx.query<{ name: string; contact: string; phone: string }>('SELECT name, contact, phone FROM party WHERE company_id=$1 AND id=$2', [companyId, partyId])).rows[0]!
  if (waMobile(c.phone)) return { name: c.contact || c.name, to: waMobile(c.phone), contactId: null, party: c.name }
  const k = (await tx.query<{ id: string; name: string; phone: string }>('SELECT id, name, phone FROM crm_contact WHERE company_id=$1 AND party_id=$2 ORDER BY is_primary DESC, name', [companyId, partyId])).rows.find(x => waMobile(x.phone))
  return { name: k?.name ?? (c.contact || c.name), to: k ? waMobile(k.phone) : '', contactId: k?.id ?? null, party: c.name }
}
const wroteLately = async (tx: Tx, companyId: string, to: string) => !!to && !!(await tx.query(`SELECT 1 FROM crm_message WHERE company_id=$1 AND channel='WhatsApp' AND direction='in' AND provider_id IS NOT NULL AND address=$2 AND at > now() - interval '24 hours' LIMIT 1`, [companyId, to])).rowCount
async function underLimit(tx: Tx, p: Principal) {
  const n = (await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM crm_message WHERE company_id=$1 AND created_by=$2 AND NOT marketing AND direction='out' AND at > now() - interval '1 hour'`, [p.companyId, p.userId])).rows[0]!.n
  if (n >= PER_HOUR) throw new HttpError(429, `You have sent ${PER_HOUR} messages in the last hour. Wait a little, then send again.`, 'rate_limited')
}
function mobile(raw: string): string {
  const n = waMobile(raw)
  if (!n) throw badRequest(waNumber(raw) ? 'That is a landline, so it has no WhatsApp. Use a mobile number.' : raw.trim() ? 'That is not a mobile number. Use the country code, for example +971 50 123 4567.' : 'Enter the WhatsApp number it goes to.')
  return n
}
const read = async (tx: Tx, companyId: string, id: string) => (await tx.query<{ status: string; error: string | null }>(`SELECT ${SENT} FROM crm_message m WHERE m.company_id=$1 AND m.id=$2`, [companyId, id])).rows[0]!

export async function docWhatsAppRoutes(app: FastifyInstance) {
  const db = app.db

  app.get('/documents/whatsapp', async req => {
    const p = me(req)
    const q = z.object({ docType: z.enum(TYPES), docId: z.string().min(1).max(80), to: z.string().max(40).optional() }).parse(req.query)
    if (!may(p, q.docType)) throw forbidden('Your role cannot send this document.')
    return withCompany(db, p.companyId, async tx => {
      const doc = await theDocument(tx, p, q.docType, q.docId), s = await waSettings(tx, p.companyId), who = await whoFor(tx, p.companyId, doc.partyId)
      return { ready: waReady(s), number: s.number, to: who.to, name: who.name, open: await wroteLately(tx, p.companyId, q.to !== undefined ? waMobile(q.to) : who.to),
        templates: (await tx.query(`SELECT id, name, body, kind, doc_file AS "docFile", wa_lang AS lang FROM crm_template WHERE company_id=$1 AND channel='WhatsApp' AND active AND wa_name <> '' AND ${q.docType === 'reminder' ? `kind LIKE 'reminder%'` : 'kind=$2'} ORDER BY kind, lower(name)`, q.docType === 'reminder' ? [p.companyId] : [p.companyId, q.docType])).rows,
        sent: (await tx.query(`SELECT ${SENT} FROM crm_message m WHERE m.company_id=$1 AND m.doc_type=$2 AND m.doc_id=$3 ORDER BY m.seq DESC LIMIT 20`, [p.companyId, q.docType, q.docId])).rows }
    })
  })

  app.post('/documents/whatsapp', { bodyLimit: 12 * 1024 * 1024 }, async req => {
    const p = me(req)
    const b = z.object({
      docType: z.enum(TYPES), docId: z.string().min(1).max(80), to: z.string().trim().max(40), how: z.enum(['send', 'opened']), text: z.string().trim().max(4000).default(''),
      templateId: z.string().max(60).nullish(), values: z.record(z.string().max(30), z.string().max(400)).default({}),
      filename: z.string().trim().max(120).regex(/^[^/\\]+\.pdf$/i, 'The attachment must be a PDF file name.').optional(), pdf: z.string().max(11 * 1024 * 1024).optional(),
      /** a payment reminder is recorded in the same step; stop: a final notice also puts the account on stop */
      record: z.object({ stop: z.boolean().default(false) }).optional(),
    }).strict().parse(req.body)
    if (!may(p, b.docType)) throw forbidden('Your role cannot send this document.')
    if (b.record && b.docType !== 'reminder') throw badRequest('Only a payment reminder is recorded.')
    const to = mobile(b.to)
    const pdf = b.pdf ? Buffer.from(b.pdf, 'base64') : null
    if (pdf && (!b.filename || pdf.length < 100 || pdf.subarray(0, 5).toString('latin1') !== '%PDF-')) throw badRequest('The attachment is not a PDF. Close the popup and try again.')
    if (pdf && pdf.length > 8 * 1024 * 1024) throw badRequest('The PDF is over 8 MB, too large to send.')

    const x = await withCompany(db, p.companyId, async tx => {
      const doc = await theDocument(tx, p, b.docType, b.docId), who = await whoFor(tx, p.companyId, doc.partyId), s = await waSettings(tx, p.companyId)
      await requireCustomerDetails(tx, p.companyId, doc.partyId)
      if (b.record) await dueReminder(tx, p, b.docId, { stop: b.record.stop, on: today() })
      let template: WaTemplate | null = null, body = b.text, withFile = !!pdf
      if (b.how === 'send') {
        if (!waReady(s)) throw badRequest('WhatsApp is not connected. An administrator connects the company number in Settings › WhatsApp.')
        await underLimit(tx, p)
        if (b.templateId) {
          const t = (await tx.query<{ body: string; wa_name: string; wa_lang: string; kind: string; doc_file: boolean }>(`SELECT body, wa_name, wa_lang, kind, doc_file FROM crm_template WHERE company_id=$1 AND id=$2 AND channel='WhatsApp' AND active AND wa_name <> ''`, [p.companyId, b.templateId])).rows[0]
          if (!t || (b.docType === 'reminder' ? !t.kind.startsWith('reminder') : t.kind !== b.docType)) throw badRequest('Choose a template for this kind of document.')
          const company = (await tx.query<{ name: string }>('SELECT name FROM company WHERE id=$1', [p.companyId])).rows[0]!.name
          const v = { ...b.values, contact: who.name, party: who.party, company, user: p.name }
          if (t.doc_file && !pdf) throw badRequest('This template goes with the PDF of the document. Wait until the PDF is ready.')
          template = { name: t.wa_name, lang: t.wa_lang, values: docValuesIn(t.kind, t.body, v) }; body = fillDoc(t.kind, t.body, v); withFile = t.doc_file
        } else if (!(await wroteLately(tx, p.companyId, to))) throw badRequest('This number has not written to you on WhatsApp in the last 24 hours, so WhatsApp takes only a template Meta has approved.')
        else if (withFile && body.length > WA_CAPTION) throw badRequest(`With the PDF the message can be at most ${WA_CAPTION} characters. Shorten it.`)
      }
      if (!body) throw badRequest('Write the message.')
      return { doc, who, s, template, body, withFile }
    })

    // the PDF is handed over first, outside the database: a refusal here leaves nothing behind
    let file: WaFile | { name: string } | null = x.withFile || (b.how === 'opened' && b.filename) ? { name: b.filename! } : null
    if (b.how === 'send' && x.withFile) file = await uploadPdf(x.s, pdf!, b.filename!).catch(e => { throw new HttpError(502, (e as WaError).message, 'whatsapp_failed') })
    const id = await withCompany(db, p.companyId, async tx => {
      const link = to === x.who.to ? x.who.contactId : null
      const nid = (await queueMessages(tx, p.companyId, [{ channel: 'WhatsApp', address: to, person: to === x.who.to ? x.who.name : x.who.party, body: x.body, template: x.template, partyId: x.doc.partyId, contactId: link, quoteId: b.docType === 'quotation' ? b.docId : null,
        status: b.how === 'send' ? 'queued' : 'opened', by: p.userId, doc: { type: b.docType, id: b.docId, no: x.doc.no, branchId: x.doc.branchId }, file }]))[0]!
      return nid
    })
    if (b.how === 'send') await sendMessages(db, p.companyId, id)
    return withCompany(db, p.companyId, async tx => {
      const m = await read(tx, p.companyId, id), went = m.status !== 'failed' && m.status !== 'stopped'
      await audit(tx, p, went ? (b.how === 'send' ? 'whatsapp' : 'whatsapp_opened') : 'whatsapp_failed', ENTITY[b.docType], b.docId, null, { to: `+${to}`, ...(file ? { attachment: file.name } : {}), ...(m.error ? { reason: m.error } : {}) }, req.ip)
      const reminder = b.record && went ? await sendReminder(tx, p, b.docId, { channel: 'WhatsApp', stop: b.record.stop, on: today() }, req.ip) : undefined
      return { ...m, ...(reminder ? { reminder } : {}) }
    })
  })
  /** What became of one message, for the popup that waits for its ticks. */
  app.get('/documents/whatsapp/:id', async req => {
    const p = me(req), { id } = req.params as { id: string }
    return withCompany(db, p.companyId, async tx => {
      const m = (await tx.query<{ created_by: string | null }>('SELECT created_by FROM crm_message WHERE company_id=$1 AND id=$2 AND doc_type IS NOT NULL', [p.companyId, id])).rows[0]
      if (!m || (m.created_by !== p.userId && !can(p, 'settings', 'create'))) throw notFound('Message')
      return read(tx, p.companyId, id)
    })
  })

  const admin = (p: Principal) => { if (!can(p, 'settings', 'create')) throw forbidden('Only an administrator can send a test message.') }
  app.post('/settings/whatsapp/test', async req => {
    const p = me(req); admin(p)
    const to = mobile(z.object({ to: z.string().trim().max(40) }).strict().parse(req.body).to)
    const id = await withCompany(db, p.companyId, async tx => {
      if (!waReady(await waSettings(tx, p.companyId))) throw badRequest('Save the number and switch WhatsApp on first.')
      await underLimit(tx, p)
      const open = await wroteLately(tx, p.companyId, to)
      const nid = (await queueMessages(tx, p.companyId, [{ channel: 'WhatsApp', address: to, person: p.name, body: open ? 'This is a test message from PROfix. WhatsApp works.' : "Meta's own sample message, Hello World", template: open ? null : { name: 'hello_world', lang: 'en_US', values: [] }, by: p.userId, doc: { type: 'test', id: '', no: '', branchId: null } }]))[0]!
      await audit(tx, p, 'whatsapp', 'wa_settings', p.companyId, null, { to: `+${to}`, test: true }, req.ip)
      return nid
    })
    await sendMessages(db, p.companyId, id)
    const m = await withCompany(db, p.companyId, tx => read(tx, p.companyId, id))
    // a number already in business has no Hello World template: writing to it first opens the 24 hours
    return m.status === 'failed' && /no approved template/.test(m.error ?? '') ? { ...m, error: 'Meta has no sample message for this number. Write anything from your phone to the company number, then send the test again.' } : m
  })
  app.get('/settings/whatsapp/messages', async req => {
    const p = me(req)
    if (!can(p, 'settings', 'view') && !can(p, 'settings', 'create')) throw forbidden()
    return withCompany(db, p.companyId, async tx => (await tx.query(`SELECT ${SENT} FROM crm_message m WHERE m.company_id=$1 AND m.channel='WhatsApp' AND m.direction='out' AND NOT m.marketing AND m.status <> 'noted' ORDER BY m.seq DESC LIMIT 30`, [p.companyId])).rows)
  })
}
