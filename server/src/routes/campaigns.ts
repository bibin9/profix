import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { badRequest, can, conflict, forbidden, notFound, requirePerm, type Principal } from '../access.js'
import { nextDocNo } from '../numbering.js'
import { today } from '../stock.js'
import { me } from '../app.js'
import { mailReady, mailSettings } from '../mail.js'
import { waReady, waSettings } from '../whatsapp.js'
import { audienceOf, fill, queueMessages, sendMessages, unknownField, valuesIn, type Channel, type Segment, type Values } from '../messages.js'

/* CRM › Campaigns (moved here from crmplus.ts in CRM stage 3): what a campaign costs, who it goes to and the message, which really
   goes out by email or WhatsApp from a queue. Viewing needs CRM view, everything else CRM create; the company may keep sending
   for its sales managers. An exhibition, event or social media campaign is not sent from here. */
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const view = (p: Principal) => requirePerm(p, 'crm', 'view')
const edit = (p: Principal) => { if (!can(p, 'crm', 'create')) throw forbidden('Your role cannot change CRM records.') }
export const isCrmManager = (p: Principal) => can(p, 'crm', 'post') && can(p, 'crm', 'export')
const ACCEPTED = `status IN ('sent','delivered','read')`
const MINE = 'FROM crm_message m WHERE m.company_id=c.company_id AND m.campaign_id=c.id'
// a campaign sent before messages were kept shows the number written down then
const CAMPAIGN = `c.id, c.doc_no AS no, c.name, c.channel, to_char(c.start_date,'YYYY-MM-DD') AS start, to_char(c.end_date,'YYYY-MM-DD') AS "end", c.budget::float AS budget, c.spent::float AS spent, c.stages, c.cities, c.message, c.subject, c.template_id AS "templateId", c.segment,
  to_char(c.sent_on,'YYYY-MM-DD') AS "sentOn", CASE WHEN EXISTS (SELECT 1 ${MINE}) THEN (SELECT count(*)::int ${MINE} AND m.direction='out' AND m.${ACCEPTED}) ELSE c.reached END AS reached, c.created_by AS by`
interface Campaign { id: string; no: string; name: string; channel: string; start: string; end: string; budget: number; spent: number; stages: string[]; cities: string[]; message: string; subject: string; templateId: string | null; segment: Segment; sentOn: string | null; reached: number | null }
const byId = async (tx: Tx, companyId: string, id: string) => (await tx.query<Campaign>(`SELECT ${CAMPAIGN} FROM crm_campaign c WHERE c.company_id=$1 AND c.id=$2`, [companyId, id])).rows[0]
/** The address customers open the opt-out page at: the service's own public one, otherwise the one this request came to. */
export const baseUrl = (req: FastifyRequest) => process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : `${req.protocol}://${req.headers.host}`

const texts = z.array(z.string().trim().min(1).max(120)).max(100)
const SegmentIn = z.object({ leads: z.boolean().optional(), categories: texts.optional(), industries: texts.optional(), groupIds: texts.optional(), sku: z.string().trim().max(80).optional(), itemCategory: z.string().trim().max(120).optional(),
  bought: z.enum(['within', 'not-within', 'never']).optional(), days: z.number().int('Enter whole days.').min(1, 'Enter 1 to 3650 days.').max(3650, 'Enter 1 to 3650 days.').optional(), minSales: z.number().min(0).max(1e12).optional() }).strict()
const CampaignIn = z.object({ name: z.string().trim().max(160).default(''), channel: z.enum(['Email', 'WhatsApp', 'Exhibition', 'Social media', 'Event']), start: z.string().default(''), end: z.string().default(''),
  budget: z.number().min(0, 'Enter the budget.').max(1e12).default(0), stages: z.array(z.enum(['Lead', 'Qualified', 'Customer', 'Inactive'])).max(4).default([]), cities: z.array(z.string().trim().max(60)).max(30).default([]),
  message: z.string().trim().max(2000).default(''), subject: z.string().trim().max(200).default(''), templateId: z.string().max(60).nullish(), segment: SegmentIn.default({}) })
type CampaignBody = z.infer<typeof CampaignIn>

export async function campaignRoutes(app: FastifyInstance) {
  const db = app.db

  const check = async (tx: Tx, p: Principal, b: CampaignBody) => {
    if (!b.name) throw badRequest('Name the campaign.')
    if (!dateStr.safeParse(b.start).success || !dateStr.safeParse(b.end).success || b.end < b.start) throw badRequest('The end date must be on or after the start date.')
    const odd = unknownField(b.message) ?? unknownField(b.subject)
    if (odd) throw badRequest(`{${odd}} is not something a message can fill in. Use {contact}, {party}, {company} or {user}.`)
    if (b.templateId) {
      const t = (await tx.query<{ channel: string }>('SELECT channel FROM crm_template WHERE company_id=$1 AND id=$2', [p.companyId, b.templateId])).rows[0]
      if (!t || t.channel !== b.channel) throw badRequest('Choose a message template of this channel.')
    }
  }
  const setting = async (tx: Tx, companyId: string) => (await tx.query<{ managers: boolean; perMinute: number }>('SELECT campaign_managers AS managers, send_per_minute AS "perMinute" FROM crm_setting WHERE company_id=$1', [companyId])).rows[0] ?? { managers: false, perMinute: 20 }
  /** What still stands in the way of sending, in words; empty when it can go. */
  const obstacles = async (tx: Tx, p: Principal, c: Campaign, people: number) => {
    const why: string[] = [], t = today()
    if (c.channel === 'Email' && !mailReady(await mailSettings(tx, p.companyId))) why.push('Email sending is not set up yet. An administrator does it in Settings › Email Sending.')
    if (c.channel === 'WhatsApp') {
      if (!waReady(await waSettings(tx, p.companyId))) why.push('WhatsApp is not connected yet. An administrator does it in Settings › WhatsApp.')
      if (!(await tx.query(`SELECT 1 FROM crm_template WHERE company_id=$1 AND id=$2 AND channel='WhatsApp' AND wa_name <> '' AND active`, [p.companyId, c.templateId])).rowCount) why.push('Choose a WhatsApp template that Meta has approved: WhatsApp takes no other message for a campaign.')
    } else if (!c.subject.trim()) why.push('Write the subject of the email.')
    if (!c.message.trim()) why.push('Write the message.')
    if (t > c.end) why.push('The campaign has ended. Change its end date to send it.')
    if (!people) why.push('Nobody to send it to: check who it goes to, and that they agreed to marketing.')
    if ((await setting(tx, p.companyId)).managers && !isCrmManager(p)) why.push('Only a sales manager sends campaigns.')
    return why
  }
  const isSent = (c: Campaign) => c.channel === 'Email' || c.channel === 'WhatsApp'

  app.get('/campaigns', async req => {
    const p = me(req); view(p)
    return withCompany(db, p.companyId, async tx => (await tx.query(`SELECT ${CAMPAIGN} FROM crm_campaign c WHERE c.company_id=$1 ORDER BY c.start_date, c.doc_no`, [p.companyId])).rows)
  })
  app.post('/campaigns', async req => {
    const p = me(req); edit(p)
    const b = CampaignIn.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      await check(tx, p, b)
      const id = randomUUID(), no = await nextDocNo(tx, p.companyId, 'CMP', today())
      await tx.query(`INSERT INTO crm_campaign (company_id, id, doc_no, name, channel, start_date, end_date, budget, stages, cities, message, created_by, subject, template_id, segment) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [p.companyId, id, no, b.name, b.channel, b.start, b.end, round2(b.budget), b.stages, b.cities.filter(Boolean), b.message, p.userId, b.subject, b.templateId || null, JSON.stringify(b.segment)])
      await audit(tx, p, 'create', 'campaign', id, null, { no, name: b.name, channel: b.channel }, req.ip)
      return byId(tx, p.companyId, id)
    })
  })
  /** Everything until it is sent; after that its name, dates and budget. */
  app.put('/campaigns/:id', async req => {
    const p = me(req); edit(p)
    const { id } = req.params as { id: string }
    const b = CampaignIn.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT 1 FROM crm_campaign WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])
      const c = await byId(tx, p.companyId, id)
      if (!c) throw notFound('Campaign')
      await check(tx, p, b)
      if (c.sentOn) await tx.query('UPDATE crm_campaign SET name=$3, start_date=$4, end_date=$5, budget=$6, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, id, b.name, b.start, b.end, round2(b.budget)])
      else await tx.query('UPDATE crm_campaign SET name=$3, start_date=$4, end_date=$5, budget=$6, channel=$7, stages=$8, cities=$9, message=$10, subject=$11, template_id=$12, segment=$13, version=version+1 WHERE company_id=$1 AND id=$2',
        [p.companyId, id, b.name, b.start, b.end, round2(b.budget), b.channel, b.stages, b.cities.filter(Boolean), b.message, b.subject, b.templateId || null, JSON.stringify(b.segment)])
      const after = await byId(tx, p.companyId, id)
      await audit(tx, p, 'update', 'campaign', id, c, after, req.ip)
      return after
    })
  })
  /** Who a campaign would reach, while its form is being filled in. */
  app.post('/campaigns/audience', async req => {
    const p = me(req); view(p)
    const b = CampaignIn.pick({ channel: true, stages: true, cities: true, segment: true }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const a = await audienceOf(tx, p, b)
      return { reach: a.people.length, noConsent: a.noConsent, optedOut: a.optedOut, noAddress: a.noAddress, some: a.people.slice(0, 100).map(x => ({ name: x.name, company: x.company, kind: x.kind })) }
    })
  })
  /** How sending stands: before it, what is missing and who it would reach; after it, what became of each message. */
  app.get('/campaigns/:id/sending', async req => {
    const p = me(req); view(p)
    const { id } = req.params as { id: string }
    return withCompany(db, p.companyId, async tx => {
      const c = await byId(tx, p.companyId, id)
      if (!c) throw notFound('Campaign')
      const may = can(p, 'crm', 'create')
      if (!isSent(c)) return { state: 'none', why: [], actions: [] }
      if (!c.sentOn) {
        const a = await audienceOf(tx, p, c), why = await obstacles(tx, p, c, a.people.length)
        return { state: 'ready', why, reach: a.people.length, noConsent: a.noConsent, optedOut: a.optedOut, noAddress: a.noAddress, perMinute: (await setting(tx, p.companyId)).perMinute,
          actions: may && !why.length ? [...(today() >= c.start ? ['send'] : []), 'schedule'] : [] }
      }
      const n = (await tx.query<Record<string, number> & { next: string | null; wait: string | null }>(
        `SELECT count(*) FILTER (WHERE direction='out')::int AS total, count(*) FILTER (WHERE status IN ('queued','sending'))::int AS waiting, count(*) FILTER (WHERE ${ACCEPTED})::int AS sent, count(*) FILTER (WHERE status IN ('delivered','read'))::int AS delivered,
                count(*) FILTER (WHERE status='read')::int AS read, count(*) FILTER (WHERE status='failed')::int AS failed, count(*) FILTER (WHERE status='stopped')::int AS stopped,
                count(DISTINCT address) FILTER (WHERE direction='in')::int AS replied, count(*) FILTER (WHERE tried_at IS NOT NULL)::int AS tried,
                to_char(min(next_try_at) FILTER (WHERE status='queued') AT TIME ZONE 'Asia/Dubai','YYYY-MM-DD HH24:MI') AS next, max(error) FILTER (WHERE status='queued') AS wait
           FROM crm_message WHERE company_id=$1 AND campaign_id=$2`, [p.companyId, id])).rows[0]!
      if (!n.total) return { state: 'before', why: [], actions: [] }
      const out = (await tx.query<{ n: number }>(`SELECT count(DISTINCT s.rec_id)::int AS n FROM crm_consent s JOIN crm_message m ON m.company_id=s.company_id AND m.id=s.message_id WHERE s.company_id=$1 AND m.campaign_id=$2 AND NOT s.agreed`, [p.companyId, id])).rows[0]!.n
      const failures = (await tx.query(`SELECT person AS name, address, error, status FROM crm_message WHERE company_id=$1 AND campaign_id=$2 AND status IN ('failed','stopped') ORDER BY status, person LIMIT 200`, [p.companyId, id])).rows
      const state = !n.waiting ? 'done' : !n.tried && n.next && n.next > (await tx.query<{ t: string }>(`SELECT to_char(now() AT TIME ZONE 'Asia/Dubai','YYYY-MM-DD HH24:MI') AS t`)).rows[0]!.t ? 'scheduled' : 'sending'
      const manager = !(await setting(tx, p.companyId)).managers || isCrmManager(p)
      return { state, ...n, optedOut: out, failures, why: [], actions: may && manager ? [...(n.waiting ? ['stop'] : []), ...(!n.waiting && n.failed ? ['retry'] : [])] : [] }
    })
  })

  /** Put it in the queue for everyone in its audience, once: now, or for a day and time while it runs. */
  app.post('/campaigns/:id/send', async req => {
    const p = me(req); edit(p)
    const { id } = req.params as { id: string }
    const b = z.object({ at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Choose a day and a time.').optional() }).parse(req.body ?? {})
    const r = await withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT 1 FROM crm_campaign WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])
      const c = await byId(tx, p.companyId, id)
      if (!c) throw notFound('Campaign')
      if (!isSent(c)) throw badRequest(`A ${c.channel.toLowerCase()} campaign is not sent from here. Record its enquiries as they come.`)
      if (c.sentOn) throw conflict(`${c.no} was already sent on ${c.sentOn}.`)
      const t = today(), at = b.at ? new Date(`${b.at}:00+04:00`) : null, day = b.at?.slice(0, 10) ?? t
      if (at && (isNaN(+at) || +at < Date.now() - 60_000)) throw badRequest('Choose a time that is still to come.')
      if (day < c.start || day > c.end) throw badRequest('Send it while the campaign is running, between its start and end dates.')
      const { people } = await audienceOf(tx, p, c), why = await obstacles(tx, p, c, people.length)
      if (why.length) throw badRequest(why.join(' '))
      const tpl = c.channel === 'WhatsApp' ? (await tx.query<{ wa_name: string; wa_lang: string; body: string }>('SELECT wa_name, wa_lang, body FROM crm_template WHERE company_id=$1 AND id=$2', [p.companyId, c.templateId])).rows[0]! : null
      const company = (await tx.query<{ name: string }>('SELECT name FROM company WHERE id=$1', [p.companyId])).rows[0]!.name
      await queueMessages(tx, p.companyId, people.map(x => {
        const v: Values = { contact: x.name, party: x.company || x.name, company, user: p.name }
        // WhatsApp sends the wording Meta approved, whatever the campaign's own text says
        return { channel: c.channel as Channel, address: x.address, person: x.name, subject: fill(c.subject, v), body: fill(tpl?.body ?? c.message, v), template: tpl ? { name: tpl.wa_name, lang: tpl.wa_lang, values: valuesIn(tpl.body, v) } : null,
          marketing: true, contactId: x.kind === 'contact' ? x.id : null, leadId: x.kind === 'lead' ? x.id : null, partyId: x.partyId, campaignId: id, baseUrl: baseUrl(req), at, by: p.userId }
      }))
      await tx.query('UPDATE crm_campaign SET sent_on=$3, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, id, day])
      await audit(tx, p, at ? 'schedule' : 'send', 'campaign', id, null, { channel: c.channel, people: people.length, ...(b.at ? { at: b.at } : {}) }, req.ip)
      return { ...await byId(tx, p.companyId, id), queued: people.length }
    })
    if (!b.at) void sendMessages(db, p.companyId).catch(e => req.log.error(e))
    return r
  })
  /** Stop what has not left yet. When nothing left at all, the campaign can be changed and sent again. */
  app.post('/campaigns/:id/stop', async req => {
    const p = me(req); edit(p)
    const { id } = req.params as { id: string }
    return withCompany(db, p.companyId, async tx => {
      if ((await setting(tx, p.companyId)).managers && !isCrmManager(p)) throw forbidden('Only a sales manager stops campaigns.')
      const c = await byId(tx, p.companyId, id)
      if (!c) throw notFound('Campaign')
      const stopped = (await tx.query(`UPDATE crm_message SET status='stopped', error='The campaign was stopped.' WHERE company_id=$1 AND campaign_id=$2 AND status='queued'`, [p.companyId, id])).rowCount ?? 0
      if (!stopped) throw conflict('Everything has already left.')
      const left = (await tx.query(`SELECT 1 FROM crm_message WHERE company_id=$1 AND campaign_id=$2 AND tried_at IS NOT NULL LIMIT 1`, [p.companyId, id])).rowCount
      if (!left) {
        await tx.query('DELETE FROM crm_message WHERE company_id=$1 AND campaign_id=$2', [p.companyId, id])
        await tx.query('UPDATE crm_campaign SET sent_on=NULL, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, id])
      }
      await audit(tx, p, 'stop', 'campaign', id, null, { stopped, back: !left }, req.ip)
      return { ...await byId(tx, p.companyId, id), stopped }
    })
  })
  /** The ones that were refused, once more: useful after a wrong mail password or a full mailbox. */
  app.post('/campaigns/:id/retry', async req => {
    const p = me(req); edit(p)
    const { id } = req.params as { id: string }
    const r = await withCompany(db, p.companyId, async tx => {
      if ((await setting(tx, p.companyId)).managers && !isCrmManager(p)) throw forbidden('Only a sales manager sends campaigns.')
      if (!(await byId(tx, p.companyId, id))) throw notFound('Campaign')
      const n = (await tx.query(`UPDATE crm_message SET status='queued', attempts=0, next_try_at=now(), error=NULL WHERE company_id=$1 AND campaign_id=$2 AND status='failed'`, [p.companyId, id])).rowCount ?? 0
      if (!n) throw conflict('No message failed.')
      await audit(tx, p, 'retry', 'campaign', id, null, { again: n }, req.ip)
      return { again: n }
    })
    void sendMessages(db, p.companyId).catch(e => req.log.error(e))
    return r
  })
  app.post('/campaigns/:id/spend', async req => {
    const p = me(req); edit(p)
    const { id } = req.params as { id: string }
    const b = z.object({ amount: z.number() }).parse(req.body)
    if (!(b.amount > 0)) throw badRequest('Enter an amount above zero.')
    return withCompany(db, p.companyId, async tx => {
      const r = await tx.query('UPDATE crm_campaign SET spent = spent + $3, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, id, round2(b.amount)])
      if (!r.rowCount) throw notFound('Campaign')
      await audit(tx, p, 'spend', 'campaign', id, null, { amount: round2(b.amount) }, req.ip)
      return byId(tx, p.companyId, id)
    })
  })
}
