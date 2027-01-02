import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, withTx, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { HttpError, badRequest, can, conflict, docVisible, forbidden, notFound, requirePerm, type Principal } from '../access.js'
import { crmSql, crmVisible, requireCrm } from '../crmAccess.js'
import { me } from '../app.js'
import { sealKey } from '../ask.js'
import { EMAIL_RE, mailReady, mailSettings } from '../mail.js'
import { checkNumber, metaTemplates, newVerifyToken, signedBy, waMobile, waNumber, waReady, waSettings, WaError, WA_OPTED_OUT, waErrorText, type WaRow } from '../whatsapp.js'
import { DOC_FIELDS, FIELDS, fill, queueAgain, queueMessages, sendMessages, setConsent, stopAddress, unknownField, valuesIn, type Channel, type Values } from '../messages.js'
import { baseUrl, isCrmManager } from './campaigns.js'

/*
 * CRM stage 3b: conversations. Every email and WhatsApp message to and from a customer or a lead in one place, written from the
 * lead, the deal, the customer or the Conversations screen, with message templates; the company's WhatsApp Business number; and
 * the two addresses the outside world calls: the opt-out page and WhatsApp's own reports.
 * A person sees a message when they may see the lead or the deal it is about; one with the customer only, everyone in the CRM.
 */
const view = (p: Principal) => requirePerm(p, 'crm', 'view')
const edit = (p: Principal) => { if (!can(p, 'crm', 'create')) throw forbidden('Your role cannot change CRM records.') }
const admin = (p: Principal) => can(p, 'settings', 'create')
const About = z.object({ kind: z.enum(['lead', 'customer', 'deal']), id: z.string().min(1).max(80) })
type About = z.infer<typeof About>
const AT = (c: string) => `to_char(${c} AT TIME ZONE 'Asia/Dubai','YYYY-MM-DD HH24:MI')`

const MESSAGE = `m.id, m.channel, m.direction, m.status, m.address, m.person, m.subject, m.body, m.error, m.marketing, m.lead_id AS "leadId", m.deal_id AS "dealId", m.party_id AS "partyId", m.contact_id AS "contactId", m.campaign_id AS "campaignId", m.quote_id AS "quoteId",
  (SELECT c.name FROM crm_campaign c WHERE c.company_id=m.company_id AND c.id=m.campaign_id) AS campaign, (SELECT q.doc_no FROM quotation q WHERE q.company_id=m.company_id AND q.id=m.quote_id) AS "quoteNo",
  (SELECT d.doc_no FROM deal d WHERE d.company_id=m.company_id AND d.id=m.deal_id) AS "dealNo", (SELECT l.doc_no FROM crm_lead l WHERE l.company_id=m.company_id AND l.id=m.lead_id) AS "leadNo",
  (SELECT u.name FROM app_user u WHERE u.company_id=m.company_id AND u.id=m.created_by) AS by, ${AT('COALESCE(m.sent_at, CASE WHEN m.status=\'queued\' THEN m.next_try_at END, m.at)')} AS at, m.handled_at IS NOT NULL AS handled, m.doc_type AS "docType", m.doc_id AS "docId", m.doc_no AS "docNo", m.file->>'name' AS file`
/** Only messages of leads and deals this person may see. */
const seenSql = (p: Principal) => {
  const l = crmSql(p, 'vl', 'crm_lead'), d = crmSql(p, 'vd', 'deal')
  return (l ? ` AND (m.lead_id IS NULL OR m.party_id IS NOT NULL OR EXISTS (SELECT 1 FROM crm_lead vl WHERE vl.company_id=m.company_id AND vl.id=m.lead_id${l}))` : '')
    + (d ? ` AND (m.deal_id IS NULL OR EXISTS (SELECT 1 FROM deal vd WHERE vd.company_id=m.company_id AND vd.id=m.deal_id${d}))` : '')
    // a message about a document names its amounts: only those who may open such a document see it, and only in their branches
    + ` AND (m.doc_type IS NULL OR (${[can(p, 'finance', 'view') ? `m.doc_type IN ('statement','reminder')` : 'false', can(p, 'sales', 'view') || can(p, 'finance', 'view') ? `m.doc_type IN ('invoice','quotation')` : 'false'].join(' OR ')}))`
    + (p.branches === 'all' ? '' : ` AND (m.branch_id IS NULL OR m.branch_id IN (${p.branches.map(x => `'${x.replace(/'/g, "''")}'`).join(',') || "''"}))`)
}
/** Told to whoever looks after the lead, the deal or the customer; nobody when it has no owner. */
const tell = (tx: Tx, companyId: string, userId: string | null, title: string, body: string, about: About | null) => userId
  ? tx.query(`INSERT INTO notification (company_id, user_id, event, doc_type, doc_id, title, body) SELECT $1,u.id,'crm.message',$3,$4,$5,$6 FROM app_user u WHERE u.company_id=$1 AND u.id=$2 AND u.active`, [companyId, userId, about?.kind ?? null, about?.id ?? null, title.slice(0, 200), body.slice(0, 300)]) : null

interface Person { /** customer: the person and address on the customer itself */ kind: 'contact' | 'lead' | 'customer'; id: string; name: string; role: string; email: string; phone: string; optIn: boolean; optedOut: boolean; whatsapp: string; /** they wrote on WhatsApp in the last 24 hours, so a message in your own words may go */ open: boolean }

export async function messageRoutes(app: FastifyInstance) {
  const db = app.db

  /** The record a conversation is about, when this person may see it. */
  const about = async (tx: Tx, p: Principal, a: About): Promise<{ partyId: string | null; leadId: string | null; dealId: string | null; name: string }> => {
    if (a.kind === 'lead') {
      await requireCrm(tx, p, 'crm_lead', a.id, 'Lead')
      const l = (await tx.query<{ name: string; company: string; customer_id: string | null }>('SELECT name, company, customer_id FROM crm_lead WHERE company_id=$1 AND id=$2', [p.companyId, a.id])).rows[0]
      if (!l) throw notFound('Lead')
      return { leadId: a.id, dealId: null, partyId: l.customer_id, name: l.company || l.name }
    }
    if (a.kind === 'deal') await requireCrm(tx, p, 'deal', a.id, 'Deal')
    const r = (await tx.query<{ id: string; name: string }>(a.kind === 'deal' ? 'SELECT p.id, p.name FROM deal d JOIN party p ON p.company_id=d.company_id AND p.id=d.customer_id WHERE d.company_id=$1 AND d.id=$2' : `SELECT id, name FROM party WHERE company_id=$1 AND id=$2 AND kind='customer'`, [p.companyId, a.id])).rows[0]
    if (!r) throw notFound(a.kind === 'deal' ? 'Deal' : 'Customer')
    return { leadId: null, dealId: a.kind === 'deal' ? a.id : null, partyId: r.id, name: r.name }
  }
  /** Who can be written to: the contacts of the customer, or the lead itself. */
  const peopleOf = async (tx: Tx, companyId: string, x: { partyId: string | null; leadId: string | null }): Promise<Person[]> => {
    const rows = (await tx.query<Omit<Person, 'whatsapp' | 'open'>>(x.partyId
      ? `SELECT 'contact' AS kind, id, name, role, email, phone, opt_in AS "optIn", opted_out AS "optedOut" FROM crm_contact WHERE company_id=$1 AND party_id=$2 ORDER BY is_primary DESC, name`
      : `SELECT 'lead' AS kind, id, name, designation AS role, email, phone, opt_in AS "optIn", opted_out AS "optedOut" FROM crm_lead WHERE company_id=$1 AND id=$2`, [companyId, x.partyId ?? x.leadId])).rows
    // many customers have only the person and address on their own form; offered unless a contact already has both of them
    if (x.partyId) {
      const c = (await tx.query<{ name: string; contact: string; email: string; phone: string }>('SELECT name, contact, email, phone FROM party WHERE company_id=$1 AND id=$2', [companyId, x.partyId])).rows[0]
      const known = (v: string, of: (r: { email: string; phone: string }) => string) => !v || rows.some(r => of(r) === v)
      const mail = (r: { email: string }) => r.email.trim().toLowerCase(), num = (r: { phone: string }) => waMobile(r.phone)
      if (c && !(known(mail(c), mail) && known(num(c), num))) rows.push({ kind: 'customer', id: x.partyId, name: c.contact || c.name, role: '', email: c.email, phone: c.phone, optIn: false, optedOut: false })
    }
    const nums = rows.map(r => waMobile(r.phone)).filter(Boolean)
    const wrote = new Set(nums.length ? (await tx.query<{ a: string }>(`SELECT DISTINCT address AS a FROM crm_message WHERE company_id=$1 AND channel='WhatsApp' AND direction='in' AND at > now() - interval '24 hours' AND provider_id IS NOT NULL AND address = ANY($2)`, [companyId, nums])).rows.map(r => r.a) : [])
    return rows.map(r => { const n = waMobile(r.phone); return { ...r, whatsapp: n, open: wrote.has(n) } })
  }
  /** Quotations, invoices and other documents emailed to the customer, from the record of emails sent. */
  const documents = async (tx: Tx, p: Principal, partyId: string) => {
    if (!can(p, 'sales', 'view') && !can(p, 'finance', 'view')) return []
    const doc = (type: string, table: string) => `SELECT g.* FROM mail_log g JOIN ${table} d ON d.company_id=g.company_id AND d.id=g.doc_id WHERE g.company_id=$1 AND g.doc_type='${type}' AND d.customer_id=$2${p.branches === 'all' ? '' : ' AND d.branch_id = ANY($3)'}`
    const rows = (await tx.query<{ id: string; docType: string; docId: string }>(`SELECT 'mail-'||g.id AS id, 'Email' AS channel, 'out' AS direction, g.status, g.recipients AS address, '' AS person, g.subject, g.attachment AS body, g.error, g.doc_type AS "docType", g.doc_id AS "docId", g.doc_no AS "docNo",
        (SELECT u.name FROM app_user u WHERE u.company_id=g.company_id AND u.id=g.user_id) AS by, ${AT('g.at')} AS at, true AS handled FROM (${[doc('quotation', 'quotation'), doc('invoice', 'sales_invoice'), doc('sales_order', 'sales_order'), doc('credit_note', 'credit_note')].join(' UNION ALL ')}
        ${can(p, 'finance', 'export') ? `UNION ALL SELECT g.* FROM mail_log g WHERE g.company_id=$1 AND g.doc_type='statement' AND g.doc_id=$2` : ''}) g ORDER BY g.at DESC LIMIT 100`, p.branches === 'all' ? [p.companyId, partyId] : [p.companyId, partyId, p.branches])).rows
    if (!p.roleDocsOnly) return rows
    const out: typeof rows = []
    for (const r of rows) if (r.docType !== 'invoice' || await docVisible(tx, p, 'sales_invoice', r.docId)) out.push(r)
    return out
  }

  app.get('/messages', async req => {
    const p = me(req); view(p)
    const a = About.parse(req.query)
    return withCompany(db, p.companyId, async tx => {
      const x = await about(tx, p, a)
      // a deal shows its own messages, and the ones with the customer that name no other deal
      const cond = a.kind === 'lead' ? 'm.lead_id=$2' : a.kind === 'deal' ? `(m.deal_id=$2 OR (m.deal_id IS NULL AND m.party_id=(SELECT customer_id FROM deal WHERE company_id=$1 AND id=$2)))` : 'm.party_id=$2'
      const rows = (await tx.query<{ at: string }>(`SELECT ${MESSAGE} FROM crm_message m WHERE m.company_id=$1 AND ${cond}${seenSql(p)} ORDER BY m.seq DESC LIMIT 200`, [p.companyId, a.id])).rows
      const docs = x.partyId && a.kind !== 'lead' ? await documents(tx, p, x.partyId) as unknown as { at: string }[] : []
      const all = [...rows, ...docs].sort((m, n) => n.at.localeCompare(m.at)).slice(0, 200)
      return { name: x.name, rows: all, people: await peopleOf(tx, p.companyId, x), email: mailReady(await mailSettings(tx, p.companyId)), whatsapp: waReady(await waSettings(tx, p.companyId)), canWrite: can(p, 'crm', 'create') }
    })
  })

  /** The Conversations screen: the latest message with each customer, lead or unknown number; the ones waiting for an answer first. */
  app.get('/conversations', async req => {
    const p = me(req); view(p)
    const q = z.object({ q: z.string().trim().max(100).default(''), show: z.enum(['waiting', 'all']).default('all') }).parse(req.query)
    return withCompany(db, p.companyId, async tx => {
      const key = `CASE WHEN m.party_id IS NOT NULL THEN 'customer:'||m.party_id WHEN m.lead_id IS NOT NULL THEN 'lead:'||m.lead_id ELSE 'number:'||m.address END`
      const rows = (await tx.query(
        `WITH t AS (SELECT DISTINCT ON (${key}) ${key} AS key, m.* FROM crm_message m WHERE m.company_id=$1 AND (NOT m.marketing OR m.direction='in')${seenSql(p)} ORDER BY ${key}, m.seq DESC),
              w AS (SELECT ${key} AS key, count(*)::int AS n FROM crm_message m WHERE m.company_id=$1 AND m.direction='in' AND m.handled_at IS NULL${seenSql(p)} GROUP BY 1)
         SELECT m.key, m.party_id AS "partyId", m.lead_id AS "leadId", m.channel, m.direction, m.status, m.person, m.address, m.subject, left(m.body,160) AS body, ${AT('COALESCE(m.sent_at,m.at)')} AS at, COALESCE(w.n,0) AS waiting,
                COALESCE((SELECT c.name FROM party c WHERE c.company_id=m.company_id AND c.id=m.party_id), (SELECT COALESCE(NULLIF(l.company,''),l.name) FROM crm_lead l WHERE l.company_id=m.company_id AND l.id=m.lead_id), m.person) AS name
           FROM t m LEFT JOIN w ON w.key=m.key
          WHERE ($3 = 'all' OR w.n > 0) AND ($2 = '' OR concat_ws(' ', m.person, m.address, m.subject, m.body, (SELECT c.name FROM party c WHERE c.company_id=m.company_id AND c.id=m.party_id), (SELECT l.company||' '||l.name FROM crm_lead l WHERE l.company_id=m.company_id AND l.id=m.lead_id)) ILIKE '%'||$2||'%')
          ORDER BY (COALESCE(w.n,0) > 0) DESC, m.seq DESC LIMIT 200`, [p.companyId, q.q.replace(/[%_\\]/g, c => '\\' + c), q.show])).rows
      return { rows, canWrite: can(p, 'crm', 'create') }
    })
  })
  /** Messages from a number nobody is recorded with. */
  app.get('/conversations/number/:address', async req => {
    const p = me(req); view(p)
    const { address } = req.params as { address: string }
    return withCompany(db, p.companyId, async tx => ({ name: `+${address}`, rows: (await tx.query(`SELECT ${MESSAGE} FROM crm_message m WHERE m.company_id=$1 AND m.address=$2 AND m.party_id IS NULL AND m.lead_id IS NULL ORDER BY m.seq DESC LIMIT 200`, [p.companyId, address])).rows, people: [], email: false, whatsapp: false, canWrite: can(p, 'crm', 'create') }))
  })
  /** A number nobody was recorded with turned out to be this customer or lead: its messages go there. */
  app.post('/conversations/number/:address/link', async req => {
    const p = me(req); edit(p)
    const { address } = req.params as { address: string }
    const a = About.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const x = await about(tx, p, a)
      const n = (await tx.query('UPDATE crm_message SET party_id=$3, lead_id=$4 WHERE company_id=$1 AND address=$2 AND party_id IS NULL AND lead_id IS NULL', [p.companyId, address, x.partyId, x.leadId])).rowCount ?? 0
      if (!n) throw notFound('Message')
      await audit(tx, p, 'link', 'message', a.id, null, { address, kind: a.kind, messages: n }, req.ip)
      return { moved: n }
    })
  })
  /** What they wrote needs no answer, or was answered some other way. */
  app.post('/conversations/handled', async req => {
    const p = me(req); edit(p)
    const b = z.object({ key: z.string().regex(/^(customer|lead|number):.{1,80}$/) }).parse(req.body), [kind, id] = [b.key.slice(0, b.key.indexOf(':')), b.key.slice(b.key.indexOf(':') + 1)]
    return withCompany(db, p.companyId, async tx => {
      const cond = kind === 'customer' ? 'm.party_id=$2' : kind === 'lead' ? 'm.lead_id=$2 AND m.party_id IS NULL' : 'm.address=$2 AND m.party_id IS NULL AND m.lead_id IS NULL'
      const n = (await tx.query(`UPDATE crm_message m SET handled_at=now() WHERE m.company_id=$1 AND m.direction='in' AND m.handled_at IS NULL AND ${cond}${seenSql(p)}`, [p.companyId, id])).rowCount ?? 0
      return { handled: n }
    })
  })

  const SendIn = z.object({
    about: About, personId: z.string().min(1, 'Choose who it goes to.').max(80), channel: z.enum(['Email', 'WhatsApp']), subject: z.string().trim().max(200).default(''), body: z.string().trim().max(4000).default(''), templateId: z.string().max(60).nullish(), quoteId: z.string().max(80).nullish(),
    // send: from PROfixs. opened: in the user's own WhatsApp. noted: sent some other way. received: they wrote it
    how: z.enum(['send', 'opened', 'noted', 'received']).default('send'),
    on: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/).optional(),
  })
  /** One message to one person, or one that was sent or received outside PROfixs written down. */
  app.post('/messages', async req => {
    const p = me(req); edit(p)
    const b = SendIn.parse(req.body)
    const at = b.on ? new Date(`${b.on}:00+04:00`) : new Date()
    if (isNaN(+at) || +at > Date.now() + 60_000) throw badRequest('The time cannot be in the future.')
    const id = await withCompany(db, p.companyId, async tx => {
      const x = await about(tx, p, b.about), who = (await peopleOf(tx, p.companyId, x)).find(y => y.id === b.personId)
      if (!who) throw badRequest('Choose who it goes to.')
      const address = b.channel === 'Email' ? who.email.trim().toLowerCase() : who.whatsapp
      if (!address || (b.channel === 'Email' && !EMAIL_RE.test(address))) throw badRequest(b.channel === 'Email' ? `${who.name} has no email address.` : `${who.name} has no mobile number.`)
      if (b.quoteId && !(await tx.query('SELECT 1 FROM quotation WHERE company_id=$1 AND id=$2 AND customer_id=$3', [p.companyId, b.quoteId, x.partyId])).rowCount) throw badRequest('Choose one of this customer\'s quotations.')
      const link = { partyId: x.partyId, leadId: x.leadId, dealId: x.dealId, quoteId: b.quoteId ?? null, contactId: who.kind === 'contact' ? who.id : null }
      if (b.how === 'received') {
        if (!b.body) throw badRequest('Write what they said.')
        const nid = randomUUID()
        // already dealt with by the person writing it down, so it does not wait for an answer
        await tx.query(`INSERT INTO crm_message (company_id, id, channel, direction, status, address, person, subject, body, contact_id, party_id, lead_id, deal_id, quote_id, created_by, at, handled_at) VALUES ($1,$2,$3,'in','received',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,now())`,
          [p.companyId, nid, b.channel, address, who.name, b.subject, b.body, link.contactId, link.partyId, link.leadId, link.dealId, link.quoteId, p.userId, at])
        await audit(tx, p, 'note_message', 'message', nid, null, { about: b.about, channel: b.channel, how: b.how }, req.ip)
        return nid
      }
      const company = (await tx.query<{ name: string }>('SELECT name FROM company WHERE id=$1', [p.companyId])).rows[0]!.name
      const v: Values = { contact: who.name, party: x.name, company, user: p.name }
      const t = b.templateId ? (await tx.query<{ channel: string; body: string; wa_name: string; wa_lang: string }>(`SELECT channel, body, wa_name, wa_lang FROM crm_template WHERE company_id=$1 AND id=$2 AND active AND kind=''`, [p.companyId, b.templateId])).rows[0] : null
      if (b.templateId && t?.channel !== b.channel) throw badRequest('Choose a message template of this channel.')
      let template = null, body = fill(b.body, v)
      if (b.how === 'send') {
        if (b.channel === 'Email') {
          if (!mailReady(await mailSettings(tx, p.companyId))) throw badRequest('Email sending is not set up yet. An administrator does it in Settings › Email Sending.')
          if (!b.subject) throw badRequest('Write the subject of the email.')
        } else {
          if (!waReady(await waSettings(tx, p.companyId))) throw badRequest('WhatsApp is not connected yet. Open it in your own WhatsApp instead.')
          if (t?.wa_name) { template = { name: t.wa_name, lang: t.wa_lang, values: valuesIn(t.body, v) }; body = fill(t.body, v) }
          else if (!who.open) throw badRequest(`${who.name} has not written on WhatsApp in the last 24 hours, so WhatsApp takes only a template Meta has approved.`)
        }
        const n = (await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM crm_message WHERE company_id=$1 AND created_by=$2 AND NOT marketing AND direction='out' AND at > now() - interval '1 hour'`, [p.companyId, p.userId])).rows[0]!.n
        if (n >= 60) throw new HttpError(429, 'You have sent 60 messages in the last hour. Use a campaign to write to many people.', 'rate_limited')
      }
      if (!body) throw badRequest('Write the message.')
      const nid = (await queueMessages(tx, p.companyId, [{ channel: b.channel as Channel, address, person: who.name, subject: b.channel === 'Email' ? fill(b.subject, v) : '', body, template, ...link, status: b.how === 'send' ? 'queued' : b.how, at: b.how === 'send' ? null : at, by: p.userId }]))[0]!
      await tx.query(`UPDATE crm_message SET handled_at=now() WHERE company_id=$1 AND direction='in' AND handled_at IS NULL AND ${x.partyId ? 'party_id=$2' : 'lead_id=$2 AND party_id IS NULL'}`, [p.companyId, x.partyId ?? x.leadId])
      if (b.how !== 'send' && x.leadId && !x.partyId) await tx.query(`UPDATE crm_lead SET last_activity=GREATEST(last_activity, ($3::timestamptz AT TIME ZONE 'Asia/Dubai')::date), status=CASE WHEN status='New' THEN 'Contacted' ELSE status END, version=version+1 WHERE company_id=$1 AND id=$2`, [p.companyId, x.leadId, at])
      await audit(tx, p, b.how === 'send' ? 'send_message' : 'note_message', 'message', nid, null, { about: b.about, channel: b.channel, to: address, how: b.how }, req.ip)
      return nid
    })
    if (b.how === 'send') await sendMessages(db, p.companyId, id)
    return withCompany(db, p.companyId, async tx => (await tx.query(`SELECT ${MESSAGE} FROM crm_message m WHERE m.company_id=$1 AND m.id=$2`, [p.companyId, id])).rows[0])
  })
  /** One that was refused, once more. */
  app.post('/messages/:id/retry', async req => {
    const p = me(req); edit(p)
    const { id } = req.params as { id: string }
    await withCompany(db, p.companyId, async tx => {
      const m = (await tx.query<{ lead_id: string | null; deal_id: string | null; party_id: string | null }>('SELECT lead_id, deal_id, party_id FROM crm_message WHERE company_id=$1 AND id=$2 AND NOT marketing', [p.companyId, id])).rows[0]
      if (!m || (m.deal_id && !(await crmVisible(tx, p, 'deal', m.deal_id))) || (m.lead_id && !m.party_id && !(await crmVisible(tx, p, 'crm_lead', m.lead_id)))) throw notFound('Message')
      if (!(await queueAgain(tx, p.companyId, { id }))) throw conflict('This message did not fail.')
    })
    await sendMessages(db, p.companyId, id)
    return withCompany(db, p.companyId, async tx => (await tx.query(`SELECT ${MESSAGE} FROM crm_message m WHERE m.company_id=$1 AND m.id=$2`, [p.companyId, id])).rows[0])
  })

  /** When someone agreed to marketing or asked us to stop, and how we know. */
  app.get('/consents/:kind/:id', async req => {
    const p = me(req); view(p)
    const { kind, id } = z.object({ kind: z.enum(['contact', 'lead']), id: z.string().max(80) }).parse(req.params)
    return withCompany(db, p.companyId, async tx => {
      if (kind === 'lead') await requireCrm(tx, p, 'crm_lead', id, 'Lead')
      return (await tx.query(`SELECT agreed, how, ${AT('at')} AS at, (SELECT name FROM app_user u WHERE u.company_id=s.company_id AND u.id=s.by_user) AS by FROM crm_consent s WHERE company_id=$1 AND kind=$2 AND rec_id=$3 ORDER BY id DESC LIMIT 50`, [p.companyId, kind, id])).rows
    })
  })

  /* ---------------- message templates and the sending rules ---------------- */
  const TEMPLATE = `id, name, channel, subject, body, wa_name AS "waName", wa_lang AS "waLang", active, kind, doc_file AS "docFile"`
  app.get('/crm-templates', async req => {
    const p = me(req); view(p)
    return withCompany(db, p.companyId, async tx => {
      const s = (await tx.query<{ perMinute: number; managersOnly: boolean }>('SELECT send_per_minute AS "perMinute", campaign_managers AS "managersOnly" FROM crm_setting WHERE company_id=$1', [p.companyId])).rows[0] ?? { perMinute: 20, managersOnly: false }
      return { rows: (await tx.query(`SELECT ${TEMPLATE} FROM crm_template WHERE company_id=$1 ORDER BY active DESC, lower(name)`, [p.companyId])).rows, ...s, canEdit: isCrmManager(p), whatsapp: waReady(await waSettings(tx, p.companyId)) }
    })
  })
  const TemplateIn = z.object({ name: z.string().trim().min(1, 'Name the template.').max(120), channel: z.enum(['Email', 'WhatsApp']), subject: z.string().trim().max(200).default(''), body: z.string().trim().min(1, 'Write the message.').max(4000),
    waName: z.string().trim().max(512).regex(/^[a-z0-9_]*$/, 'The name at Meta has only small letters, numbers and underscores.').default(''), waLang: z.string().trim().max(20).regex(/^([a-z]{2,3}(_[A-Z]{2})?)?$/, 'The language as Meta writes it, such as en, en_US or ar.').default(''), active: z.boolean().default(true),
    // left out: what the template is for stays as it is (a new one: written by hand and in campaigns)
    kind: z.enum(['', 'invoice', 'quotation', 'statement', 'reminder_1', 'reminder_2', 'reminder_3']).optional(), docFile: z.boolean().optional() })
  const saveTemplate = async (tx: Tx, p: Principal, id: string, b: z.infer<typeof TemplateIn>, fresh: boolean, ip: string) => {
    const was = fresh ? undefined : (await tx.query<{ kind: string; doc_file: boolean }>('SELECT kind, doc_file FROM crm_template WHERE company_id=$1 AND id=$2', [p.companyId, id])).rows[0]
    const kind = b.channel === 'WhatsApp' ? b.kind ?? was?.kind ?? '' : '', docFile = !!kind && !!b.waName && (b.docFile ?? was?.doc_file ?? false)
    if (b.channel === 'Email' && b.kind) throw badRequest('The email of a document is set in Settings › Email Sending.')
    const odd = unknownField(b.body, kind) ?? unknownField(b.subject)
    if (odd) throw badRequest(kind ? `{${odd}} is not something this template can fill in. Use ${[...FIELDS, ...DOC_FIELDS[kind]!].map(f => `{${f}}`).join(', ')}.` : `{${odd}} is not something a message can fill in. Use {contact}, {party}, {company} or {user}.`)
    if (b.channel === 'WhatsApp' && !!b.waName !== !!b.waLang) throw badRequest('Enter both the name and the language Meta approved the template under.')
    if ((await tx.query('SELECT 1 FROM crm_template WHERE company_id=$1 AND channel=$2 AND lower(name)=lower($3) AND id <> $4', [p.companyId, b.channel, b.name, id])).rowCount) throw conflict(`There is already a template called ${b.name}.`)
    const x = [p.companyId, id, b.name, b.channel, b.channel === 'Email' ? b.subject : '', b.body, b.channel === 'WhatsApp' ? b.waName : '', b.channel === 'WhatsApp' ? b.waLang : '', b.active, p.userId, kind, docFile]
    if (fresh) await tx.query('INSERT INTO crm_template (company_id, id, name, channel, subject, body, wa_name, wa_lang, active, updated_by, kind, doc_file) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)', x)
    else if (!(await tx.query('UPDATE crm_template SET name=$3, channel=$4, subject=$5, body=$6, wa_name=$7, wa_lang=$8, active=$9, updated_by=$10, updated_at=now(), kind=$11, doc_file=$12 WHERE company_id=$1 AND id=$2', x)).rowCount) throw notFound('Template')
    await audit(tx, p, fresh ? 'create' : 'update', 'crm_template', id, null, { ...b }, ip)
    return (await tx.query(`SELECT ${TEMPLATE} FROM crm_template WHERE company_id=$1 AND id=$2`, [p.companyId, id])).rows[0]
  }
  const manage = (p: Principal) => { if (!isCrmManager(p)) throw forbidden('Only a sales manager can change the message templates.') }
  app.post('/crm-templates', async req => {
    const p = me(req); manage(p)
    const b = TemplateIn.parse(req.body)
    return withCompany(db, p.companyId, tx => saveTemplate(tx, p, randomUUID(), b, true, req.ip))
  })
  app.put('/crm-templates/:id', async req => {
    const p = me(req); manage(p)
    const { id } = req.params as { id: string }, b = TemplateIn.parse(req.body)
    return withCompany(db, p.companyId, tx => saveTemplate(tx, p, id, b, false, req.ip))
  })
  app.put('/crm-templates/rules/sending', async req => {
    const p = me(req); manage(p)
    const b = z.object({ perMinute: z.number().int('Enter a whole number.').min(1, 'Enter 1 to 600 messages.').max(600, 'Enter 1 to 600 messages.'), managersOnly: z.boolean() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      await tx.query('INSERT INTO crm_setting (company_id, send_per_minute, campaign_managers) VALUES ($1,$2,$3) ON CONFLICT (company_id) DO UPDATE SET send_per_minute=$2, campaign_managers=$3', [p.companyId, b.perMinute, b.managersOnly])
      await audit(tx, p, 'update', 'crm_sending', p.companyId, null, b, req.ip)
      return b
    })
  })
  /** Bring in the templates Meta has approved. Ones with a picture or values in the heading or a button are left out,
   *  and so is one with a document in the heading, unless its name says which of our documents it is for. */
  app.post('/crm-templates/from-meta', async req => {
    const p = me(req); manage(p)
    const s = await withCompany(db, p.companyId, tx => waSettings(tx, p.companyId))
    if (!waReady(s)) throw badRequest('Connect WhatsApp first, in Settings › WhatsApp.')
    if (!s.wabaId) throw badRequest('Enter the WhatsApp Business Account ID in Settings › WhatsApp first.')
    const all = await metaTemplates(s).catch(e => { throw new HttpError(502, (e as Error).message, 'whatsapp_failed') })
    const WORDS = ['contact', 'party', 'company', 'user']
    // what the values usually stand for, in the order of the wording PROfixs suggests; the person checks it on the template
    const ORDER: Record<string, string[]> = { invoice: ['contact', 'docNo', 'date', 'amount', 'dueDate', 'company'], quotation: ['contact', 'docNo', 'amount', 'validUntil', 'company'], statement: ['contact', 'company', 'from', 'to', 'balance'], reminder: ['contact', 'company', 'overdue', 'invoices', 'payBy'] }
    const out = { added: 0, updated: 0, skipped: 0 }
    await withCompany(db, p.companyId, async tx => {
      for (const t of all) {
        if (t.status !== 'APPROVED') continue
        const body = t.components?.find(c => c.type === 'BODY')?.text ?? '', head = t.components?.find(c => c.type === 'HEADER'), n = new Set([...body.matchAll(/\{\{(\w+)\}\}/g)].map(m => m[1]!)).size
        const kind = head?.format === 'DOCUMENT' ? /invoice|bill/i.test(t.name) ? 'invoice' : /quot|offer|proposal/i.test(t.name) ? 'quotation' : /statement|soa/i.test(t.name) ? 'statement' : /final/i.test(t.name) ? 'reminder_3' : /second|firm/i.test(t.name) ? 'reminder_2' : /remind|overdue/i.test(t.name) ? 'reminder_1' : null : ''
        const words = kind ? ORDER[kind.replace(/_\d/, '')]! : WORDS
        const plain = kind !== null && !!body && n <= words.length && [...body.matchAll(/\{\{(\w+)\}\}/g)].every((m, i) => m[1] === String(i + 1)) && (!head || !!kind || (head.format === 'TEXT' && !/\{\{/.test(head.text ?? ''))) && !t.components?.some(c => c.buttons?.some(x => /\{\{/.test(x.url ?? '')))
        if (!plain) { out.skipped++; continue }
        const text = body.replace(/\{\{(\d+)\}\}/g, (_, i) => `{${words[Number(i) - 1]}}`)
        const have = (await tx.query<{ id: string }>(`SELECT id FROM crm_template WHERE company_id=$1 AND channel='WhatsApp' AND wa_name=$2 AND wa_lang=$3`, [p.companyId, t.name, t.language])).rows[0]
        if (have) { out.updated++; await tx.query('UPDATE crm_template SET active=true, updated_at=now(), updated_by=$3 WHERE company_id=$1 AND id=$2', [p.companyId, have.id, p.userId]); continue }
        await saveTemplate(tx, p, randomUUID(), { name: `${t.name} (${t.language})`.slice(0, 120), channel: 'WhatsApp', subject: '', body: text.slice(0, 4000), waName: t.name, waLang: t.language, active: true, ...(kind ? { kind: kind as 'invoice', docFile: true } : {}) }, true, req.ip); out.added++
      }
    })
    return out
  })

  /* ---------------- the WhatsApp Business number ---------------- */
  const shown = (s: WaRow, p: Principal, req: Parameters<typeof baseUrl>[0]) => ({ enabled: s.enabled, number: s.number, phoneNumberId: s.phoneNumberId, wabaId: s.wabaId, hasToken: !!s.tokenEnc, tokenHint: s.tokenHint, hasSecret: !!s.secretEnc, secretHint: s.secretHint,
    ready: waReady(s), heardAt: s.heardAt, updatedAt: s.updatedAt, updatedBy: s.updatedBy, canManage: admin(p), webhook: `${baseUrl(req)}/api/public/whatsapp`, verifyToken: admin(p) ? s.verifyToken : '' })
  app.get('/settings/whatsapp', async req => {
    const p = me(req)
    if (!can(p, 'settings', 'view') && !admin(p)) throw forbidden('Only an administrator can see the WhatsApp settings.')
    return withCompany(db, p.companyId, async tx => shown(await waSettings(tx, p.companyId), p, req))
  })
  app.put('/settings/whatsapp', async req => {
    const p = me(req)
    if (!admin(p)) throw forbidden('Only an administrator can connect WhatsApp.')
    const long = (label: string) => z.string().trim().regex(/^(\d{8,20})?$/, `${label}: a long number copied from Meta, not your phone number.`)
    const b = z.object({ enabled: z.boolean(), phoneNumberId: long('Phone number ID'), wabaId: long('WhatsApp Business Account ID'), token: z.string().trim().min(20, 'Paste the whole access token.').max(1000).optional(), secret: z.string().trim().regex(/^[0-9a-f]{32}$/i, 'App secret: 32 letters and numbers, from Meta App Dashboard › Settings › Basic.').optional() }).strict().parse(req.body)
    const before = await withCompany(db, p.companyId, tx => waSettings(tx, p.companyId))
    const next: WaRow = { ...before, enabled: b.enabled, phoneNumberId: b.phoneNumberId, wabaId: b.wabaId, tokenEnc: b.token ? sealKey(b.token) : before.tokenEnc, tokenHint: b.token ? '…' + b.token.slice(-4) : before.tokenHint, secretEnc: b.secret ? sealKey(b.secret) : before.secretEnc, secretHint: b.secret ? '…' + b.secret.slice(-4) : before.secretHint, verifyToken: before.verifyToken || newVerifyToken() }
    if (b.enabled) {
      if (!b.phoneNumberId || !next.tokenEnc) throw badRequest('Enter the phone number ID and the access token before switching WhatsApp on.')
      // asked of Meta before it is saved, so a wrong token is found here and not by a customer
      const got = await checkNumber(next).catch(e => { throw new HttpError(e instanceof WaError && !e.again ? 400 : 502, (e as Error).message, 'whatsapp_failed') })
      next.number = waNumber(got.display_phone_number) || next.number
    }
    return withCompany(db, p.companyId, async tx => {
      await tx.query(`INSERT INTO wa_settings (company_id, enabled, number, phone_number_id, waba_id, token_enc, token_hint, secret_enc, secret_hint, verify_token, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        ON CONFLICT (company_id) DO UPDATE SET enabled=$2, number=$3, phone_number_id=$4, waba_id=$5, token_enc=$6, token_hint=$7, secret_enc=$8, secret_hint=$9, verify_token=$10, updated_by=$11, updated_at=now()`,
        [p.companyId, next.enabled, next.number, next.phoneNumberId, next.wabaId, next.tokenEnc, next.tokenHint, next.secretEnc, next.secretHint, next.verifyToken, p.userId])
      const trail = (s: WaRow) => ({ enabled: s.enabled, number: s.number, phoneNumberId: s.phoneNumberId, wabaId: s.wabaId, tokenHint: s.tokenHint, secretHint: s.secretHint })
      await audit(tx, p, 'update', 'wa_settings', p.companyId, trail(before), trail(next), req.ip)
      return shown(await waSettings(tx, p.companyId), p, req)
    })
  })

  /* ---------------- called from outside, without signing in ---------------- */
  await app.register(async pub => {
    pub.removeAllContentTypeParsers()
    pub.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: 3 * 1024 * 1024 }, (_req, body, done) => done(null, body))

    const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
    const page = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Stop offers</title>
<style>body{font:16px/1.6 system-ui,sans-serif;color:#1c2430;background:#f4f6f8;margin:0;display:grid;place-items:center;min-height:100vh}main{background:#fff;border-radius:12px;padding:32px;margin:16px;max-width:460px;box-shadow:0 1px 4px #0002}h1{font-size:20px;margin:0 0 8px}p{margin:8px 0}button{font:inherit;font-weight:600;background:#0f766e;color:#fff;border:0;border-radius:8px;padding:12px 20px;margin-top:12px;cursor:pointer;min-height:44px}[dir=rtl]{margin-top:20px;color:#5b6675}</style></head><body><main>${body}</main></body></html>`
    const find = async (token: string) => /^[\w-]{20,40}$/.test(token) ? (await withTx(db, async tx => (await tx.query<{ company_id: string; id: string }>('SELECT * FROM crm_message_of_token($1)', [token])).rows[0])) ?? null : null
    const GONE = page('<h1>This link no longer works</h1><p>Reply to the message and ask us to stop.</p>')
    /** The page behind "To stop them". Opening it changes nothing: mail filters open every link by themselves. */
    pub.get('/public/stop/:token', async (req, reply) => {
      const m = await find((req.params as { token: string }).token)
      reply.type('text/html; charset=utf-8').header('cache-control', 'no-store')
      if (!m) return reply.status(404).send(GONE)
      const x = await withCompany(db, m.company_id, async tx => (await tx.query<{ address: string; company: string }>('SELECT m.address, c.name AS company FROM crm_message m JOIN company c ON c.id=m.company_id WHERE m.company_id=$1 AND m.id=$2', [m.company_id, m.id])).rows[0]!)
      return page(`<h1>Stop offers from ${esc(x.company)}?</h1><p>${esc(x.address)} will get no more offers. Messages about your own orders and invoices still arrive.</p><p dir="rtl">لن تصلك عروض أخرى من ${esc(x.company)}. تبقى الرسائل الخاصة بطلباتك وفواتيرك.</p><form method="post"><button>Stop offers · إيقاف العروض</button></form>`)
    })
    /** The button of that page, and the one-click button mail programs show themselves (RFC 8058). */
    pub.post('/public/stop/:token', async (req, reply) => {
      const m = await find((req.params as { token: string }).token)
      reply.type('text/html; charset=utf-8').header('cache-control', 'no-store')
      if (!m) return reply.status(404).send(GONE)
      await withCompany(db, m.company_id, async tx => {
        const x = (await tx.query<{ channel: Channel; address: string; contact_id: string | null; lead_id: string | null }>('SELECT channel, address, contact_id, lead_id FROM crm_message WHERE company_id=$1 AND id=$2', [m.company_id, m.id])).rows[0]!
        // the person it went to, also when their address has changed since, and everyone else with that address
        if (x.contact_id) await setConsent(tx, m.company_id, { kind: 'contact', id: x.contact_id }, false, 'Used the link in a message', null, m.id)
        if (x.lead_id) await setConsent(tx, m.company_id, { kind: 'lead', id: x.lead_id }, false, 'Used the link in a message', null, m.id)
        await stopAddress(tx, m.company_id, x.channel, x.address, 'Used the link in a message', m.id)
      })
      return page('<h1>Done</h1><p>You will get no more offers from us.</p><p dir="rtl">تم. لن تصلك عروض أخرى منا.</p>')
    })

    /** Meta asks once whether this address is ours. */
    pub.get('/public/whatsapp', async (req, reply) => {
      const q = req.query as Record<string, string>
      const ok = q['hub.mode'] === 'subscribe' && typeof q['hub.verify_token'] === 'string' && (await withTx(db, async tx => (await tx.query<{ ok: boolean }>('SELECT wa_verify_known($1) AS ok', [q['hub.verify_token']])).rows[0]!.ok))
      if (!ok) return reply.status(403).type('text/plain').send('no')
      return reply.type('text/plain; charset=utf-8').header('x-content-type-options', 'nosniff').send(String(q['hub.challenge'] ?? '').replace(/[^\w-]/g, ''))
    })
    /** What WhatsApp reports: what became of a message, and what people write. Only believed when signed with the app's secret. */
    pub.post('/public/whatsapp', async (req, reply) => {
      const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
      let j: Hook
      try { j = JSON.parse(raw.toString('utf8')) as Hook } catch { return reply.status(400).send({ ok: false }) }
      let known = false
      for (const e of Array.isArray(j?.entry) ? j.entry : []) for (const c of Array.isArray(e?.changes) ? e.changes : []) {
        const v = c?.value, phone = v?.metadata?.phone_number_id
        if (c?.field !== 'messages' || typeof phone !== 'string') continue
        for (const companyId of await withTx(db, async tx => (await tx.query<{ id: string }>('SELECT wa_companies_of($1) AS id', [phone])).rows.map(r => r.id))) {
          const s = await withCompany(db, companyId, tx => waSettings(tx, companyId))
          if (!signedBy(s, raw, req.headers['x-hub-signature-256'])) continue
          known = true
          await withCompany(db, companyId, async tx => {
            await tx.query('UPDATE wa_settings SET heard_at=now() WHERE company_id=$1', [companyId])
            for (const x of v.statuses ?? []) await reported(tx, companyId, x)
            for (const m of v.messages ?? []) await received(tx, companyId, m, v.contacts?.find(k => k.wa_id === m.from)?.profile?.name ?? '')
          })
        }
      }
      return known ? { ok: true } : reply.status(403).send({ ok: false })
    })
  })
}

interface Hook { entry?: { changes?: { field?: string; value: { metadata?: { phone_number_id?: string }; contacts?: { wa_id?: string; profile?: { name?: string } }[]; statuses?: Status[]; messages?: Incoming[] } }[] }[] }
interface Status { id?: string; status?: string; timestamp?: string; errors?: { code?: number; title?: string; error_data?: { details?: string } }[] }
interface Incoming { id?: string; from?: string; timestamp?: string; type?: string; text?: { body?: string }; button?: { text?: string }; interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } }; [k: string]: unknown }
const when = (t: string | undefined) => { const n = Number(t); return n > 0 ? new Date(n * 1000) : new Date() }
/** Reports arrive in any order and more than once: a message only moves forward. */
async function reported(tx: Tx, companyId: string, x: Status) {
  if (!x.id) return
  const at = when(x.timestamp)
  if (x.status === 'delivered') await tx.query(`UPDATE crm_message SET status=CASE WHEN status='read' THEN status ELSE 'delivered' END, delivered_at=COALESCE(delivered_at,$3), error=NULL WHERE company_id=$1 AND provider_id=$2`, [companyId, x.id, at])
  if (x.status === 'read') await tx.query(`UPDATE crm_message SET status='read', read_at=COALESCE(read_at,$3), delivered_at=COALESCE(delivered_at,$3), error=NULL WHERE company_id=$1 AND provider_id=$2`, [companyId, x.id, at])
  if (x.status === 'failed') {
    const e = x.errors?.[0], code = Number(e?.code ?? 0)
    const m = (await tx.query<{ address: string; id: string }>(`UPDATE crm_message SET status='failed', error=$3 WHERE company_id=$1 AND provider_id=$2 AND status='sent' RETURNING id, address`, [companyId, x.id, waErrorText(code, e?.error_data?.details ?? e?.title ?? 'not delivered')])).rows[0]
    if (m && code === WA_OPTED_OUT) await stopAddress(tx, companyId, 'WhatsApp', m.address, 'Asked WhatsApp to stop offers', m.id)
  }
}
/** The whole message is one of these words: they want no more offers. */
const STOP = new Set(['stop', 'stop promotions', 'stop offers', 'unsubscribe', 'cancel', 'opt out', 'optout', 'الغاء', 'إلغاء', 'توقف', 'ايقاف', 'إيقاف', 'الغاء الاشتراك', 'إلغاء الاشتراك', 'إيقاف العروض'])
async function received(tx: Tx, companyId: string, m: Incoming, profile: string) {
  const from = typeof m.from === 'string' ? waNumber('+' + m.from) : ''
  if (!m.id || !from || m.type === 'reaction' || m.type === 'system') return
  const text = (m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? '').trim().slice(0, 4000) || `(${m.type ?? 'message'}: open WhatsApp to see it)`
  const last = 'length(regexp_replace(x.phone,\'\\D\',\'\',\'g\')) >= 8 AND right(regexp_replace(x.phone,\'\\D\',\'\',\'g\'),9)=right($2,9)'
  const k = (await tx.query<{ id: string; name: string; party_id: string; salesman_id: string | null }>(`SELECT x.id, x.name, x.party_id, p.salesman_id FROM crm_contact x JOIN party p ON p.company_id=x.company_id AND p.id=x.party_id WHERE x.company_id=$1 AND ${last} ORDER BY (p.kind='customer') DESC, x.is_primary DESC LIMIT 1`, [companyId, from])).rows[0]
  const l = k ? undefined : (await tx.query<{ id: string; name: string; owner_id: string | null; customer_id: string | null }>(`SELECT x.id, x.name, x.owner_id, x.customer_id FROM crm_lead x WHERE x.company_id=$1 AND x.merged_into IS NULL AND ${last} ORDER BY (x.status <> 'Unqualified') DESC, x.created DESC LIMIT 1`, [companyId, from])).rows[0]
  // else the customer whose own form has the number, or whoever this number was last recorded with
  const c = k || l ? undefined : (await tx.query<{ party_id: string | null; lead_id: string | null; name: string; to_user: string | null }>(
    `SELECT * FROM (SELECT 1 AS o, 0::bigint AS s, x.id AS party_id, NULL::text AS lead_id, COALESCE(NULLIF(x.contact,''),x.name) AS name, x.salesman_id AS to_user FROM party x WHERE x.company_id=$1 AND x.kind='customer' AND ${last}
       UNION ALL (SELECT 2, m.seq, m.party_id, m.lead_id, m.person, COALESCE((SELECT salesman_id FROM party x WHERE x.company_id=$1 AND x.id=m.party_id), (SELECT owner_id FROM crm_lead x WHERE x.company_id=$1 AND x.id=m.lead_id))
                    FROM crm_message m WHERE m.company_id=$1 AND m.address=$2 AND (m.party_id IS NOT NULL OR m.lead_id IS NOT NULL) ORDER BY m.seq DESC LIMIT 1)) q ORDER BY o, s DESC LIMIT 1`, [companyId, from])).rows[0]
  // the last thing we wrote to this number says which deal, and which campaign, this answers
  const to = (await tx.query<{ deal_id: string | null; campaign_id: string | null; created_by: string | null }>(`SELECT deal_id, campaign_id, created_by FROM crm_message WHERE company_id=$1 AND address=$2 AND direction='out' AND sent_at > now() - interval '14 days' ORDER BY seq DESC LIMIT 1`, [companyId, from])).rows[0]
  const id = randomUUID(), stop = STOP.has(text.toLowerCase().replace(/[.!،,]+$/, '').trim())
  const r = await tx.query(`INSERT INTO crm_message (company_id, id, channel, direction, status, address, person, body, contact_id, party_id, lead_id, deal_id, campaign_id, provider_id, at, handled_at) VALUES ($1,$2,'WhatsApp','in','received',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT DO NOTHING`,
    [companyId, id, from, k?.name ?? l?.name ?? (c?.name || profile.slice(0, 120)), text, k?.id ?? null, k?.party_id ?? l?.customer_id ?? c?.party_id ?? null, l?.id ?? c?.lead_id ?? null, to?.deal_id ?? null, to?.campaign_id ?? null, m.id, when(m.timestamp), stop ? new Date() : null])
  if (!r.rowCount) return
  if (stop) await stopAddress(tx, companyId, 'WhatsApp', from, 'Wrote STOP on WhatsApp', id)
  if (l) await tx.query(`UPDATE crm_lead SET last_activity=(now() AT TIME ZONE 'Asia/Dubai')::date, status=CASE WHEN status='New' THEN 'Contacted' ELSE status END, version=version+1 WHERE company_id=$1 AND id=$2`, [companyId, l.id])
  if (stop) return
  const who = l?.owner_id ?? k?.salesman_id ?? c?.to_user ?? to?.created_by ?? null
  await tell(tx, companyId, who, `${k?.name ?? l?.name ?? (c?.name || profile || '+' + from)} wrote on WhatsApp`, text, k ? { kind: 'customer', id: k.party_id } : l ? { kind: 'lead', id: l.id } : c?.party_id ? { kind: 'customer', id: c.party_id } : c?.lead_id ? { kind: 'lead', id: c.lead_id } : null)
}
