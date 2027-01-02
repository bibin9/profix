/*
 * Messages of the CRM (stage 3): who agreed to marketing, who a campaign reaches, and the queue every email and WhatsApp
 * message leaves from.
 * - Marketing goes only to someone who agreed and has not asked us to stop. That is looked at when the campaign is sent and
 *   again for each message just before it leaves, so an opt-out in between counts.
 * - A message counts as sent only when the mail server or WhatsApp has taken it.
 * - Messages are claimed in a short transaction and sent after, so no database lock is held while the other side answers. If
 *   PROfixs stops in the middle of one, it is shown as unsure and is never sent twice by itself.
 * - A refusal that may pass (the server is busy or cannot be reached) is tried again after 1, 5, 30 and 120 minutes.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { withCompany, withTx, type Db, type Tx } from './db.js'
import type { Principal } from './access.js'
import { crmSql } from './crmAccess.js'
import { mailBody, mailErrorText, mailReady, mailSettings, sendMail } from './mail.js'
import { WA_OPTED_OUT, WaError, sendWhatsApp, waMobile, waReady, waSettings, type WaFile, type WaTemplate } from './whatsapp.js'

export type Channel = 'Email' | 'WhatsApp'
export const RETRY_MIN = [1, 5, 30, 120]
const CLAIM_MIN = 10
const BATCH = 25

/* ---- consent --------------------------------------------------------------------------------------------- */

const digits = (c: string) => `right(regexp_replace(${c},'\\D','','g'),9)`
/** Everyone with this address: the contacts and leads it belongs to. */
async function whoseAddress(tx: Tx, companyId: string, channel: Channel, address: string): Promise<{ kind: 'contact' | 'lead'; id: string }[]> {
  const same = channel === 'Email' ? 'lower(x.email)=lower($2)' : `length(regexp_replace(x.phone,'\\D','','g')) >= 8 AND ${digits('x.phone')}=right($2,9)`
  return (await tx.query<{ kind: 'contact' | 'lead'; id: string }>(`SELECT 'contact' AS kind, x.id FROM crm_contact x WHERE x.company_id=$1 AND ${same} UNION ALL SELECT 'lead', x.id FROM crm_lead x WHERE x.company_id=$1 AND x.merged_into IS NULL AND ${same}`, [companyId, address])).rows
}
/** Someone agreed to marketing, or asked us to stop. Kept with the day and how we know; offers still waiting for them are stopped. */
export async function setConsent(tx: Tx, companyId: string, who: { kind: 'contact' | 'lead'; id: string }, agreed: boolean, how: string, by: string | null, messageId: string | null = null): Promise<boolean> {
  const table = who.kind === 'contact' ? 'crm_contact' : 'crm_lead'
  const r = await tx.query(`UPDATE ${table} SET opt_in=$3, opted_out=NOT $3, consent_on=(now() AT TIME ZONE 'Asia/Dubai')::date, consent_how=$4, version=version+1 WHERE company_id=$1 AND id=$2 AND (opt_in <> $3 OR opted_out = $3)`, [companyId, who.id, agreed, how])
  if (!r.rowCount) return false
  await tx.query('INSERT INTO crm_consent (company_id, kind, rec_id, agreed, how, message_id, by_user) VALUES ($1,$2,$3,$4,$5,$6,$7)', [companyId, who.kind, who.id, agreed, how, messageId, by])
  if (!agreed) await tx.query(`UPDATE crm_message SET status='stopped', error='Asked us to stop before it was sent.' WHERE company_id=$1 AND marketing AND status='queued' AND ${who.kind === 'contact' ? 'contact_id' : 'lead_id'}=$2`, [companyId, who.id])
  return true
}
/** An opt-out that came from an address: it counts for everyone recorded with it, by email and by WhatsApp. */
export async function stopAddress(tx: Tx, companyId: string, channel: Channel, address: string, how: string, messageId: string | null): Promise<number> {
  let n = 0
  for (const w of await whoseAddress(tx, companyId, channel, address)) if (await setConsent(tx, companyId, w, false, how, null, messageId)) n++
  await tx.query(`UPDATE crm_message SET status='stopped', error='Asked us to stop before it was sent.' WHERE company_id=$1 AND marketing AND status='queued' AND channel=$2 AND lower(address)=lower($3)`, [companyId, channel, address])
  return n
}

/* ---- the people a campaign reaches ------------------------------------------------------------------------ */

/** Beyond the stage and the city: what they buy, their category or industry, and whether leads are asked as well. */
export interface Segment { leads?: boolean; categories?: string[]; industries?: string[]; groupIds?: string[]; sku?: string; itemCategory?: string; bought?: 'within' | 'not-within' | 'never'; days?: number; minSales?: number }
export interface Person { kind: 'contact' | 'lead'; id: string; name: string; partyId: string | null; company: string; address: string }
export interface Audience { people: Person[]; /** fit the campaign, but did not agree */ noConsent: number; optedOut: number; /** agreed, without an email or a mobile number */ noAddress: number }
export async function audienceOf(tx: Tx, p: Principal, c: { channel: string; stages: string[]; cities: string[]; segment: Segment }): Promise<Audience> {
  const s = c.segment ?? {}, args: unknown[] = [p.companyId, c.stages, c.cities], arg = (v: unknown) => `$${args.push(v)}`
  const cust: string[] = [], lead: string[] = []
  if (s.categories?.length) cust.push(`p.category = ANY(${arg(s.categories)}::text[])`)
  if (s.groupIds?.length) cust.push(`p.customer_group_id = ANY(${arg(s.groupIds)}::text[])`)
  if (s.leads && s.industries?.length) lead.push(`x.industry = ANY(${arg(s.industries)}::text[])`)
  const sold = 'v.company_id=p.company_id AND v.customer_id=p.id'
  if (s.sku || s.itemCategory) {
    const it = (a: string) => s.sku ? `${a}.sku=${arg(s.sku)}` : `EXISTS (SELECT 1 FROM item i WHERE i.company_id=${a}.company_id AND i.sku=${a}.sku AND i.category=${arg(s.itemCategory)})`
    // interested: bought it, was quoted it or has it on a deal; a lead: asked about it
    cust.push(`(EXISTS (SELECT 1 FROM sales_invoice v JOIN sales_invoice_line l ON l.company_id=v.company_id AND l.invoice_id=v.id WHERE ${sold} AND ${it('l')})
      OR EXISTS (SELECT 1 FROM quotation q JOIN sales_line l ON l.company_id=q.company_id AND l.doc_kind='q' AND l.doc_id=q.id WHERE q.company_id=p.company_id AND q.customer_id=p.id AND ${it('l')})
      OR EXISTS (SELECT 1 FROM deal d JOIN deal_line l ON l.company_id=d.company_id AND l.deal_id=d.id WHERE d.company_id=p.company_id AND d.customer_id=p.id AND ${it('l')}))`)
    if (s.leads) lead.push(`EXISTS (SELECT 1 FROM crm_lead_item l WHERE l.company_id=x.company_id AND l.lead_id=x.id AND ${it('l')})`)
  }
  const recent = () => `EXISTS (SELECT 1 FROM sales_invoice v WHERE ${sold} AND v.doc_date > current_date - ${arg(s.days ?? 90)}::int)`, ever = `EXISTS (SELECT 1 FROM sales_invoice v WHERE ${sold})`
  if (s.bought === 'within') cust.push(recent())
  if (s.bought === 'not-within') cust.push(`${ever} AND NOT ${recent()}`)
  if (s.bought === 'never') cust.push(`NOT ${ever}`)
  if (s.minSales) cust.push(`(SELECT COALESCE(sum(v.subtotal),0) FROM sales_invoice v WHERE ${sold} AND v.doc_date > current_date - 365) >= ${arg(s.minSales)}::numeric`)
  const and = (xs: string[]) => xs.map(x => ` AND ${x}`).join('')
  const rows = (await tx.query<Person & { agreed: boolean; out: boolean; email: string; phone: string }>(
    `SELECT 'contact' AS kind, k.id, k.name, k.party_id AS "partyId", p.name AS company, k.email, k.phone, k.opt_in AS agreed, k.opted_out AS out
       FROM crm_contact k JOIN party p ON p.company_id=k.company_id AND p.id=k.party_id
      WHERE k.company_id=$1 AND p.kind='customer' AND p.counterpart_id IS NULL AND p.merged_into IS NULL AND NOT p.unapproved AND (p.active OR p.stage='Inactive')
        AND (cardinality($2::text[]) = 0 OR p.stage = ANY($2)) AND (cardinality($3::text[]) = 0 OR p.city = ANY($3))${and(cust)}
     ${s.leads ? `UNION ALL SELECT 'lead', x.id, x.name, NULL, x.company, x.email, x.phone, x.opt_in, x.opted_out FROM crm_lead x
      WHERE x.company_id=$1 AND x.merged_into IS NULL AND x.status IN ('New','Contacted','Qualified') AND (cardinality($3::text[]) = 0 OR x.city = ANY($3))${and(lead)}${crmSql(p, 'x', 'crm_lead')}` : ''}
     ORDER BY 1, 3`, args)).rows
  const address = (r: { email: string; phone: string }) => c.channel === 'WhatsApp' ? waMobile(r.phone) : r.email.trim().toLowerCase()
  // someone who asked us to stop is left out also where the same address is recorded a second time
  const outs = new Set((await tx.query<{ email: string; phone: string }>('SELECT email, phone FROM crm_contact WHERE company_id=$1 AND opted_out UNION ALL SELECT email, phone FROM crm_lead WHERE company_id=$1 AND opted_out', [p.companyId])).rows.map(address).filter(Boolean))
  const seen = new Set<string>(), out: Audience = { people: [], noConsent: 0, optedOut: 0, noAddress: 0 }
  for (const r of rows) {
    const a = address(r)
    if (r.out || (a && outs.has(a))) out.optedOut++
    else if (!r.agreed) out.noConsent++
    else if (!a) out.noAddress++
    else if (!seen.has(a)) { seen.add(a); out.people.push({ kind: r.kind, id: r.id, name: r.name, partyId: r.partyId, company: r.company, address: a }) }
  }
  return out
}

/* ---- the text -------------------------------------------------------------------------------------------- */

/** What a message may take from the person it goes to. The same words as the email templates of the documents. */
export const FIELDS = ['contact', 'party', 'company', 'user'] as const
export type Values = Record<typeof FIELDS[number], string>
export const fill = (text: string, v: Values) => text.replace(/\{(contact|party|company|user)\}/g, (_, k: keyof Values) => v[k])
/** What a template for a document may take from that document, beside the four above: in the order Meta's own examples use them. */
export const DOC_FIELDS: Record<string, readonly string[]> = {
  invoice: ['docNo', 'date', 'amount', 'dueDate', 'balance'], quotation: ['docNo', 'date', 'amount', 'validUntil'], statement: ['from', 'to', 'balance'],
  reminder_1: ['overdue', 'invoices', 'payBy'], reminder_2: ['overdue', 'invoices', 'payBy'], reminder_3: ['overdue', 'invoices', 'payBy'],
}
const allowed = (kind: string) => [...FIELDS, ...(DOC_FIELDS[kind] ?? [])] as string[]
export const fillDoc = (kind: string, text: string, v: Record<string, string>) => text.replace(/\{(\w+)\}/g, (all, k: string) => allowed(kind).includes(k) ? v[k] ?? '' : all)
export const docValuesIn = (kind: string, text: string, v: Record<string, string>) => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]!).filter(k => allowed(kind).includes(k)).map(k => v[k] ?? '')
/** The values of a WhatsApp template, in the order the fields stand in it. */
export const valuesIn = (text: string, v: Values) => [...text.matchAll(/\{(contact|party|company|user)\}/g)].map(m => v[m[1] as keyof Values])
export const unknownField = (text: string, kind = '') => [...text.matchAll(/\{([A-Za-z]+)\}/g)].map(m => m[1]!).find(k => !allowed(kind).includes(k))
const footer = (company: string, url: string, arabic: boolean) => arabic
  ? `\n\n--\nوصلتك هذه الرسالة لأنك وافقت على تلقي عروض ${company}.\nلإيقافها: ${url}`
  : `\n\n--\nYou get this because you agreed to receive offers from ${company}.\nTo stop them: ${url}`
export const stopLink = (m: { base_url: string; token: string }) => `${m.base_url}/api/public/stop/${m.token}`

/* ---- the queue ------------------------------------------------------------------------------------------- */

export interface NewMessage { channel: Channel; address: string; person: string; subject?: string; body: string; template?: WaTemplate | null; marketing?: boolean; contactId?: string | null; partyId?: string | null; leadId?: string | null; dealId?: string | null
  quoteId?: string | null; campaignId?: string | null; baseUrl?: string; status?: 'queued' | 'opened' | 'noted'; at?: Date | null; by: string
  /** about a document: which one, its branch, and its PDF at Meta (only the name when it went with the user's own WhatsApp) */
  doc?: { type: 'invoice' | 'quotation' | 'statement' | 'reminder' | 'test'; id: string; no: string; branchId: string | null }; file?: WaFile | { name: string } | null }
export async function queueMessages(tx: Tx, companyId: string, ms: NewMessage[]): Promise<string[]> {
  const rows = ms.map(m => ({ id: randomUUID(), channel: m.channel, status: m.status ?? 'queued', address: m.address, person: m.person, subject: m.subject ?? '', body: m.body, template: m.template ?? null, marketing: !!m.marketing,
    contact_id: m.contactId ?? null, party_id: m.partyId ?? null, lead_id: m.leadId ?? null, deal_id: m.dealId ?? null, quote_id: m.quoteId ?? null, campaign_id: m.campaignId ?? null,
    token: m.marketing ? randomBytes(20).toString('base64url') : null, base_url: m.baseUrl ?? '', next_try_at: (m.at ?? new Date()).toISOString(), created_by: m.by, sent_at: m.status === 'opened' || m.status === 'noted' ? (m.at ?? new Date()).toISOString() : null,
    doc_type: m.doc?.type ?? null, doc_id: m.doc?.id ?? null, doc_no: m.doc?.no ?? '', branch_id: m.doc?.branchId ?? null, file: m.file ?? null }))
  for (let i = 0; i < rows.length; i += 500) await tx.query(
    `INSERT INTO crm_message (company_id, id, channel, direction, status, address, person, subject, body, template, marketing, contact_id, party_id, lead_id, deal_id, quote_id, campaign_id, token, base_url, next_try_at, created_by, sent_at, doc_type, doc_id, doc_no, branch_id, file)
     SELECT $1, r.id, r.channel, 'out', r.status, r.address, r.person, r.subject, r.body, r.template, r.marketing, r.contact_id, r.party_id, r.lead_id, r.deal_id, r.quote_id, r.campaign_id, r.token, r.base_url, r.next_try_at, r.created_by, r.sent_at, r.doc_type, r.doc_id, r.doc_no, r.branch_id, r.file
       FROM jsonb_to_recordset($2::jsonb) AS r(id text, channel text, status text, address text, person text, subject text, body text, template jsonb, marketing boolean, contact_id text, party_id text, lead_id text, deal_id text, quote_id text, campaign_id text, token text, base_url text, next_try_at timestamptz, created_by text, sent_at timestamptz, doc_type text, doc_id text, doc_no text, branch_id text, file jsonb)`,
    [companyId, JSON.stringify(rows.slice(i, i + 500))])
  return rows.map(r => r.id)
}

/** Failed ones wait to go again, to the address the person has now: a wrong one is usually corrected first. */
export async function queueAgain(tx: Tx, companyId: string, where: { id: string } | { campaignId: string }): Promise<number> {
  const rows = (await tx.query<{ id: string; channel: Channel; address: string; email: string | null; phone: string | null }>(
    `SELECT m.id, m.channel, m.address, CASE WHEN m.contact_id IS NOT NULL THEN k.email WHEN m.party_id IS NULL THEN l.email END AS email, CASE WHEN m.contact_id IS NOT NULL THEN k.phone WHEN m.party_id IS NULL THEN l.phone END AS phone
       FROM crm_message m LEFT JOIN crm_contact k ON k.company_id=m.company_id AND k.id=m.contact_id LEFT JOIN crm_lead l ON l.company_id=m.company_id AND l.id=m.lead_id
      WHERE m.company_id=$1 AND ${'id' in where ? 'm.id=$2' : 'm.campaign_id=$2'} AND (m.status='failed'${'id' in where ? ` OR (m.status='queued' AND m.error IS NOT NULL)` : ''}) FOR UPDATE OF m`, [companyId, 'id' in where ? where.id : where.campaignId])).rows
  for (const m of rows) await tx.query(`UPDATE crm_message SET status='queued', attempts=0, next_try_at=now(), error=NULL, address=$3 WHERE company_id=$1 AND id=$2`, [companyId, m.id, (m.channel === 'Email' ? m.email?.trim().toLowerCase() : waMobile(m.phone)) || m.address])
  return rows.length
}

interface Out { id: string; channel: Channel; address: string; subject: string; body: string; template: WaTemplate | null; marketing: boolean; token: string | null; base_url: string; attempts: number; contact_id: string | null; lead_id: string | null; party_id: string | null; file: WaFile | null; ok: boolean }
/** Send what is due for one company. `only`: just this message, without waiting for the campaign ones before it. */
export async function sendMessages(db: Db, companyId: string, only?: string): Promise<{ sent: number; refused: number }> {
  const done = { sent: 0, refused: 0 }
  const got = await withCompany(db, companyId, async tx => {
    const mail = await mailSettings(tx, companyId), wa = await waSettings(tx, companyId), company = (await tx.query<{ name: string }>('SELECT name FROM company WHERE id=$1', [companyId])).rows[0]?.name ?? ''
    await tx.query(`UPDATE crm_message SET status='failed', error='PROfixs stopped while it was sending this one, so it may have arrived. Check before you send it again.' WHERE company_id=$1 AND status='sending' AND next_try_at <= now()`, [companyId])
    const on = [...(mailReady(mail) ? ['Email'] : []), ...(waReady(wa) ? ['WhatsApp'] : [])]
    if (!on.length) return null
    // one runner at a time counts and claims, so two of them never go over the number a minute
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`crm_message:${companyId}`])
    const room = (await tx.query<{ n: number }>(`SELECT COALESCE((SELECT send_per_minute FROM crm_setting WHERE company_id=$1), 20) - (SELECT count(*)::int FROM crm_message WHERE company_id=$1 AND marketing AND tried_at > now() - interval '1 minute') AS n`, [companyId])).rows[0]!.n
    const rows = (await tx.query<Out>(
      `WITH due AS (SELECT id FROM crm_message WHERE company_id=$1 AND status='queued' AND next_try_at <= now() AND channel = ANY($2) AND ($4::text IS NULL OR id=$4) AND (NOT marketing OR id IN (SELECT id FROM crm_message WHERE company_id=$1 AND marketing AND status='queued' AND next_try_at <= now() AND channel = ANY($2) ORDER BY next_try_at, seq LIMIT $5))
                     ORDER BY marketing, next_try_at, seq LIMIT $3 FOR UPDATE SKIP LOCKED)
       UPDATE crm_message m SET status='sending', attempts=m.attempts+1, tried_at=now(), next_try_at=now() + make_interval(mins => $6) FROM due WHERE m.company_id=$1 AND m.id=due.id
       RETURNING m.id, m.channel, m.address, m.subject, m.body, m.template, m.marketing, m.token, m.base_url, m.attempts, m.contact_id, m.lead_id, m.party_id, m.file,
         (NOT m.marketing OR COALESCE((SELECT k.opt_in AND NOT k.opted_out FROM crm_contact k WHERE k.company_id=$1 AND k.id=m.contact_id), (SELECT l.opt_in AND NOT l.opted_out FROM crm_lead l WHERE l.company_id=$1 AND l.id=m.lead_id), false)) AS ok`,
      [companyId, on, BATCH, only ?? null, Math.max(0, room), CLAIM_MIN])).rows
    return { mail, wa, company, rows }
  })
  /** Set once the account itself is refused: the rest of this run waits, instead of knocking again for each message. */
  const down = new Map<Channel, string>()
  for (const m of got?.rows ?? []) {
    let error: string | null = null, again = false, provider: string | null = null, stopped = false
    if (!m.ok) { stopped = true; error = 'Asked us to stop before it was sent.' }
    else if (down.has(m.channel)) { error = down.get(m.channel)!; again = true }
    else try {
      if (m.channel === 'Email') {
        const link = m.marketing ? stopLink({ base_url: m.base_url, token: m.token! }) : ''
        const r = await sendMail(got!.mail, { to: [m.address], subject: m.subject, ...mailBody(m.body, link ? footer(got!.company, link, /[\u0600-\u06FF]/.test(m.body)) : ''),
          ...(link ? { noCopy: true, headers: { 'List-Unsubscribe': `<${link}>`, ...(link.startsWith('https:') ? { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : {}) } } : {}) })
        provider = r.messageId || null
      } else provider = await sendWhatsApp(got!.wa, m.address, { ...(m.template ? { template: m.template } : { text: m.body }), file: m.file })
    } catch (e) {
      if (e instanceof WaError) {
        error = e.message; again = e.again || e.account
        if (e.account) down.set('WhatsApp', error)
        if (e.code === WA_OPTED_OUT) await withCompany(db, companyId, tx => stopAddress(tx, companyId, 'WhatsApp', m.address, 'Asked WhatsApp to stop offers', m.id))
      } else {
        const x = e as { code?: string; responseCode?: number; command?: string }
        error = mailErrorText(e)
        if (x.command === 'DATA' && !x.responseCode) error = 'The mail server did not answer after the email was handed over, so it may have arrived. Check before you send it again.'
        else if (x.code === 'EAUTH' || !x.responseCode) { again = true; down.set('Email', error) }
        else again = x.responseCode < 500
      }
    }
    await withCompany(db, companyId, async tx => {
      if (error === null) {
        await tx.query(`UPDATE crm_message SET status='sent', sent_at=now(), error=NULL, provider_id=$3 WHERE company_id=$1 AND id=$2`, [companyId, m.id, provider])
        await contacted(tx, companyId, m)
      } else {
        const wait = again ? RETRY_MIN[m.attempts - 1] : undefined
        await tx.query(`UPDATE crm_message SET status=$3, error=$4, next_try_at=now() + make_interval(mins => $5) WHERE company_id=$1 AND id=$2`, [companyId, m.id, stopped ? 'stopped' : wait === undefined ? 'failed' : 'queued', error, wait ?? 0])
      }
    })
    if (error === null) done.sent++; else done.refused++
  }
  return done
}
/** A message that went out counts as contact with the person. A campaign does not count as talking to a lead. */
async function contacted(tx: Tx, companyId: string, m: Pick<Out, 'contact_id' | 'lead_id' | 'party_id' | 'marketing'>) {
  const on = `(now() AT TIME ZONE 'Asia/Dubai')::date`
  if (m.contact_id) await tx.query(`UPDATE crm_contact SET last_contact=${on} WHERE company_id=$1 AND id=$2 AND last_contact IS DISTINCT FROM ${on}`, [companyId, m.contact_id])
  if (m.lead_id && !m.party_id && !m.marketing) await tx.query(`UPDATE crm_lead SET last_activity=${on}, status=CASE WHEN status='New' THEN 'Contacted' ELSE status END, version=version+1 WHERE company_id=$1 AND id=$2 AND (status='New' OR last_activity IS DISTINCT FROM ${on})`, [companyId, m.lead_id])
}
/** Send what is due for every company (the server's timer). One company's trouble does not hold up another. */
export async function sendAllMessages(db: Db) {
  const ids = await withTx(db, async tx => (await tx.query<{ id: string }>('SELECT crm_message_companies_due() AS id')).rows.map(r => r.id))
  for (const id of ids) try { await sendMessages(db, id) } catch (e) { console.error('CRM messages failed for a company:', (e as Error).message) }
}
