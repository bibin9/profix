import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { HttpError, can, forbidden, notFound, requirePerm, type Principal } from '../access.js'
import { crmVisible } from '../crmAccess.js'
import { customerSuggestions, dealSuggestions, opens, repeatSoon, suggestionsOn, type Suggestion } from '../crmSuggest.js'
import { aiErrorText, aiSettings, monthUsage, openKey } from '../ask.js'
import { factsOf, NotWritten, writeBrief, writeDraft } from '../crmWrite.js'
import { me } from '../app.js'

/* CRM stage 4: suggestions with their reasons (rules, no AI), and Claude's summary before a meeting and first draft of a message. */
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const HIDE_DAYS = 30
const view = (p: Principal) => requirePerm(p, 'crm', 'view')

export async function suggestionRoutes(app: FastifyInstance) {
  const db = app.db

  const open = async (tx: Tx, p: Principal, list: Suggestion[]) => {
    const hidden = new Set((await tx.query<{ k: string }>(`SELECT kind||':'||ref_id AS k FROM crm_suggestion_hidden WHERE company_id=$1 AND user_id=$2 AND until > $3::date`, [p.companyId, p.userId, today()])).rows.map(r => r.k))
    return list.filter(s => !hidden.has(`${s.kind}:${s.id}`))
  }

  /** One customer's, one deal's, or (My Work) those of the customers one person looks after, with the ones nobody does. */
  app.get('/crm-suggestions', async req => {
    const p = me(req); view(p)
    const q = z.object({ customer: z.string().max(80).optional(), deal: z.string().max(80).optional(), who: z.string().max(80).optional() }).parse(req.query)
    return withCompany(db, p.companyId, async tx => {
      if (!(await suggestionsOn(tx, p.companyId))) return { on: false, rows: [], more: 0 }
      if (q.customer) return { on: true, rows: await open(tx, p, await customerSuggestions(tx, p, today(), q.customer)), more: 0 }
      if (q.deal) return { on: true, rows: await open(tx, p, await dealSuggestions(tx, p, today(), q.deal)), more: 0 }
      const who = q.who || p.userId, theirs = (o: string | null) => o === who || o === null
      const rows = (await open(tx, p, await customerSuggestions(tx, p, today()))).filter(s => theirs(s.ownerId))
      return { on: true, rows: rows.slice(0, 50), more: Math.max(0, rows.length - 50), soon: await repeatSoon(tx, p, today(), theirs) }
    })
  })
  app.post('/crm-suggestions/hide', async req => {
    const p = me(req); view(p)
    const b = z.object({ kind: z.enum(['quiet', 'repeat', 'drop', 'margin', 'together', 'pace']), id: z.string().min(1).max(80) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      await tx.query(`INSERT INTO crm_suggestion_hidden (company_id, user_id, kind, ref_id, until) VALUES ($1,$2,$3,$4,$5::date + ${HIDE_DAYS}) ON CONFLICT (company_id, user_id, kind, ref_id) DO UPDATE SET until=EXCLUDED.until`, [p.companyId, p.userId, b.kind, b.id, today()])
      return { days: HIDE_DAYS }
    })
  })

  /** Claude writes from the facts this person may open. Nothing is saved or sent. */
  app.post('/ai/crm', async (req, reply) => {
    const p = me(req)
    if (!can(p, 'crm', 'create')) throw forbidden('Your role cannot change CRM records.')
    const b = z.object({ task: z.enum(['brief', 'draft']), about: z.object({ kind: z.enum(['lead', 'customer', 'deal']), id: z.string().min(1).max(80) }), lang: z.enum(['en', 'ar']).default('en'),
      channel: z.enum(['Email', 'WhatsApp']).default('Email'), to: z.string().trim().max(120).default(''), words: z.string().trim().max(600, 'Keep it under 600 letters.').default('') }).parse(req.body)
    if (b.task === 'draft' && !b.words) throw new HttpError(400, 'Say what the message is about.', 'bad_request')
    const pre = await withCompany(db, p.companyId, async tx => {
      const s = await aiSettings(tx, p.companyId), u = await monthUsage(tx, p.companyId)
      if (!s.crmHelp || !s.apiKeyEnc) throw new HttpError(409, 'Summaries and drafts are not turned on for this company. An administrator can turn them on in Settings › Smart Alerts & AI Ask.', 'ai_off')
      const table = b.about.kind === 'lead' ? 'crm_lead' as const : 'deal' as const
      if (b.about.kind !== 'customer' && !opens(p, `${b.about.kind}s`, 'crm')) throw forbidden('Your role cannot open this screen.')
      if (b.about.kind !== 'customer' && !(await crmVisible(tx, p, table, b.about.id))) throw notFound(b.about.kind === 'lead' ? 'Lead' : 'Deal')
      const r = (await tx.query<{ name: string; party: string | null }>(b.about.kind === 'lead' ? `SELECT COALESCE(NULLIF(company,''), name) AS name, customer_id AS party FROM crm_lead WHERE company_id=$1 AND id=$2`
        : b.about.kind === 'deal' ? 'SELECT c.name, c.id AS party FROM deal d JOIN party c ON c.company_id=d.company_id AND c.id=d.customer_id WHERE d.company_id=$1 AND d.id=$2' : `SELECT name, id AS party FROM party WHERE company_id=$1 AND id=$2 AND kind='customer'`, [p.companyId, b.about.id])).rows[0]
      if (!r) throw notFound(b.about.kind === 'lead' ? 'Lead' : b.about.kind === 'deal' ? 'Deal' : 'Customer')
      const company = (await tx.query<{ name: string }>('SELECT name FROM company WHERE id=$1', [p.companyId])).rows[0]?.name ?? ''
      return { s, u, company, f: await factsOf(tx, p, today(), { name: r.name, partyId: r.party, leadId: b.about.kind === 'lead' ? b.about.id : null, dealId: b.about.kind === 'deal' ? b.about.id : null }) }
    })
    const { s, u, f } = pre, key = openKey(s.apiKeyEnc!)
    if (!key) throw new HttpError(409, 'The saved API key can no longer be read. An administrator needs to enter it again in Settings.', 'ai_key')
    const log = (st: string, t: { input: number; output: number }, error: string | null) => withCompany(db, p.companyId, tx => tx.query('INSERT INTO ai_usage (company_id, user_id, question, status, input_tokens, output_tokens, tools, error) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [p.companyId, p.userId, `${b.task === 'brief' ? 'Summary of' : `${b.channel} draft for`} ${f.name}${b.words ? `: ${b.words}` : ''}`.slice(0, 500), st, t.input, t.output, [b.task === 'brief' ? 'crm_brief' : 'crm_draft'], error]))
    if (u.used >= s.monthlyTokenCap) {
      await log('capped', { input: 0, output: 0 }, null)
      throw new HttpError(409, `This month's AI allowance (${s.monthlyTokenCap.toLocaleString('en-US')} tokens) is used up. An administrator can raise the cap in Settings, or wait for next month.`, 'ai_capped')
    }
    try {
      const { tokens, ...out } = b.task === 'brief' ? await writeBrief({ apiKey: key, settings: s, f, lang: b.lang })
        : await writeDraft({ apiKey: key, settings: s, f, lang: b.lang, channel: b.channel, to: b.to || f.name, from: p.name, company: pre.company, about: b.words })
      await log('ok', tokens, null)
      return { ...out, used: f.used }
    } catch (e) {
      const text = e instanceof NotWritten ? e.message : aiErrorText(e)
      await log('error', e instanceof NotWritten ? e.tokens : { input: 0, output: 0 }, text)
      req.log.warn({ err: (e as Error).message }, 'crm writing failed')
      reply.code(502)
      return { code: 'ai_error', message: text }
    }
  })
}
