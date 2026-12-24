import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { withCompany } from '../db.js'
import { audit } from '../audit.js'
import { can, forbidden, badRequest, HttpError } from '../access.js'
import { me } from '../app.js'
import { today } from '../stock.js'
import { smartAlerts, alertSettings, AlertSettings, defaultAlertSettings, ruleVisible, RULE_LABEL } from '../alerts.js'
import { AI_MODELS, MODEL_LABEL, aiSettings, monthUsage, sealKey, openKey, ask, aiErrorText } from '../ask.js'

/*
 * Smart alerts and AI Ask (15 Dec). Alerts: GET /smart-alerts (GET /alerts is the older cash-sale and batch list, unchanged), worked out for the signed-in user's role and branches;
 * the thresholds under /settings/alerts. Ask: POST /ai/ask, a paid add-on that is off until an administrator turns it
 * on with the company's own Anthropic API key (/settings/ai); /ai/status and /ai/usage show what has been used.
 */
const RULES = Object.keys(RULE_LABEL) as (keyof typeof RULE_LABEL)[]
const isAdmin = (p: ReturnType<typeof me>) => can(p, 'settings', 'create')
const seesSettings = (p: ReturnType<typeof me>) => can(p, 'settings', 'view') || can(p, 'settings', 'create')

export async function assistRoutes(app: FastifyInstance) {
  const db = app.db

  /* ---------------- smart alerts ---------------- */
  app.get('/smart-alerts', async req => {
    const p = me(req)
    const q = z.object({ rule: z.enum(RULES as [string, ...string[]]).optional(), branch: z.string().max(40).optional() }).parse(req.query)
    // the branch chosen at the top narrows the alerts, never widens them past the user's own branches
    const one = q.branch && q.branch !== 'all' ? q.branch : null
    if (one && p.branches !== 'all' && !p.branches.includes(one)) throw forbidden('That branch is not one of yours.')
    const scoped = one ? { ...p, branches: [one] } : p
    return withCompany(db, p.companyId, async tx => {
      const r = await smartAlerts(tx, scoped, today(), q.rule as keyof typeof RULE_LABEL | undefined)
      // which rules this user could ever see, and whether each is on: the screen says what it checks
      const rules = RULES.filter(id => ruleVisible(p, id)).map(id => ({ id, label: RULE_LABEL[id], on: r.settings[id].on }))
      return { asOf: r.asOf, alerts: r.alerts, rules }
    })
  })

  app.get('/settings/alerts', async req => {
    const p = me(req)
    if (!seesSettings(p)) throw forbidden('Only an administrator can see the alert settings.')
    return withCompany(db, p.companyId, async tx => ({ settings: await alertSettings(tx, p.companyId), defaults: defaultAlertSettings(), labels: RULE_LABEL }))
  })
  app.put('/settings/alerts', async req => {
    const p = me(req)
    if (!isAdmin(p)) throw forbidden('Only an administrator can change the alert settings.')
    const b = AlertSettings.parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const before = await alertSettings(tx, p.companyId)
      await tx.query(`INSERT INTO alert_settings (company_id, settings, updated_by) VALUES ($1,$2,$3)
        ON CONFLICT (company_id) DO UPDATE SET settings=$2, updated_by=$3, updated_at=now()`, [p.companyId, JSON.stringify(b), p.userId])
      await audit(tx, p, 'update', 'alert_settings', p.companyId, before, b, req.ip)
      return { settings: b }
    })
  })

  /* ---------------- AI Ask ---------------- */
  const status = async (req: FastifyRequest) => {
    const p = me(req)
    return withCompany(db, p.companyId, async tx => {
      const s = await aiSettings(tx, p.companyId), u = await monthUsage(tx, p.companyId)
      return { enabled: s.enabled && !!s.apiKeyEnc, readBills: s.readBills && !!s.apiKeyEnc && can(p, 'finance', 'create'), crmHelp: s.crmHelp && !!s.apiKeyEnc && can(p, 'crm', 'create'), configured: !!s.apiKeyEnc, model: s.model, cap: s.monthlyTokenCap, used: u.used, questions: u.questions, month: u.month, canManage: isAdmin(p), canAsk: can(p, 'reports', 'view') }
    })
  }
  app.get('/ai/status', status)

  app.get('/settings/ai', async req => {
    const p = me(req)
    if (!seesSettings(p)) throw forbidden('Only an administrator can see the AI settings.')
    return withCompany(db, p.companyId, async tx => {
      const s = await aiSettings(tx, p.companyId), u = await monthUsage(tx, p.companyId)
      // the key itself never leaves the server: only whether there is one and its last four characters
      return { enabled: s.enabled, readBills: s.readBills, crmHelp: s.crmHelp, hasKey: !!s.apiKeyEnc, keyHint: s.keyHint, model: s.model, monthlyTokenCap: s.monthlyTokenCap, updatedAt: s.updatedAt, updatedBy: s.updatedBy,
        models: AI_MODELS.map(id => ({ id, label: MODEL_LABEL[id] })), used: u.used, questions: u.questions, month: u.month, canManage: isAdmin(p) }
    })
  })
  app.put('/settings/ai', async req => {
    const p = me(req)
    if (!isAdmin(p)) throw forbidden('Only an administrator can change the AI settings.')
    const b = z.object({
      enabled: z.boolean(), model: z.enum(AI_MODELS), monthlyTokenCap: z.number().int().min(1000).max(100_000_000),
      // a new key replaces the old; leave it out to keep the one saved; clearKey removes it (and turns Ask off)
      readBills: z.boolean().optional(), crmHelp: z.boolean().optional(), apiKey: z.string().trim().min(20).max(400).regex(/^[A-Za-z0-9_-]+$/, 'That does not look like an API key.').optional(), clearKey: z.boolean().optional(),
    }).strict().parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const before = await aiSettings(tx, p.companyId)
      const hasKey = b.clearKey ? false : !!(b.apiKey || before.apiKeyEnc)
      if (b.enabled && !hasKey) throw badRequest('Enter the company\'s Anthropic API key before turning AI Ask on.')
      const readBills = hasKey && (b.readBills ?? before.readBills)
      if (b.readBills && !hasKey) throw badRequest('Enter the company\'s Anthropic API key before turning on reading bills.')
      const crmHelp = hasKey && (b.crmHelp ?? before.crmHelp)
      if (b.crmHelp && !hasKey) throw badRequest('Enter the company\'s Anthropic API key before turning on summaries and drafts.')
      const enc = b.clearKey ? null : b.apiKey ? sealKey(b.apiKey) : before.apiKeyEnc
      const hint = b.clearKey ? null : b.apiKey ? b.apiKey.slice(-4) : before.keyHint
      await tx.query(`INSERT INTO ai_settings (company_id, enabled, api_key_enc, key_hint, model, monthly_token_cap, updated_by, read_bills, crm_help) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        ON CONFLICT (company_id) DO UPDATE SET enabled=$2, api_key_enc=$3, key_hint=$4, model=$5, monthly_token_cap=$6, updated_by=$7, read_bills=$8, crm_help=$9, updated_at=now()`,
        [p.companyId, b.enabled && hasKey, enc, hint, b.model, b.monthlyTokenCap, p.userId, readBills, crmHelp])
      // the audit trail records that the key changed, never the key
      const view = (x: { enabled: boolean; readBills: boolean; crmHelp: boolean; model: string; monthlyTokenCap: number; keyHint: string | null }) => ({ enabled: x.enabled, readBills: x.readBills, crmHelp: x.crmHelp, model: x.model, monthlyTokenCap: x.monthlyTokenCap, key: x.keyHint ? `…${x.keyHint}` : null })
      await audit(tx, p, 'update', 'ai_settings', p.companyId, view(before), view({ enabled: b.enabled && hasKey, readBills, crmHelp, model: b.model, monthlyTokenCap: b.monthlyTokenCap, keyHint: hint }), req.ip)
      return { enabled: b.enabled && hasKey, readBills, crmHelp, hasKey, keyHint: hint, model: b.model, monthlyTokenCap: b.monthlyTokenCap }
    })
  })

  app.get('/ai/usage', async req => {
    const p = me(req)
    const admin = seesSettings(p)
    return withCompany(db, p.companyId, async tx => {
      const s = await aiSettings(tx, p.companyId), u = await monthUsage(tx, p.companyId)
      // an administrator sees everyone's questions; anyone else only their own
      const recent = (await tx.query<{ at: string; user: string; question: string; status: string; tokens: number; tools: string[] }>(
        `SELECT to_char(a.at AT TIME ZONE 'Asia/Dubai','YYYY-MM-DD HH24:MI') AS at, coalesce(x.name, a.user_id) AS user, a.question, a.status, a.input_tokens + a.output_tokens AS tokens, a.tools
           FROM ai_usage a LEFT JOIN app_user x ON x.company_id=a.company_id AND x.id=a.user_id
          WHERE a.company_id=$1 AND ($2::text IS NULL OR a.user_id=$2) ORDER BY a.at DESC, a.id DESC LIMIT 50`, [p.companyId, admin ? null : p.userId])).rows
      const byUser = admin ? (await tx.query<{ user: string; questions: number; tokens: number }>(
        `SELECT coalesce(x.name, a.user_id) AS user, count(*)::int AS questions, sum(a.input_tokens + a.output_tokens)::int AS tokens
           FROM ai_usage a LEFT JOIN app_user x ON x.company_id=a.company_id AND x.id=a.user_id
          WHERE a.company_id=$1 AND a.at >= date_trunc('month', now()) GROUP BY 1 ORDER BY 3 DESC`, [p.companyId])).rows : []
      return { month: u.month, used: u.used, questions: u.questions, bills: u.bills, written: u.written, cap: s.monthlyTokenCap, model: s.model, byUser, recent }
    })
  })

  app.post('/ai/ask', async (req, reply) => {
    const p = me(req)
    if (!can(p, 'reports', 'view')) throw forbidden('Your role cannot use reports, so it cannot ask questions about them.')
    const b = z.object({ question: z.string().trim().min(3, 'Type a question.').max(500, 'Keep the question under 500 characters.') }).parse(req.body)
    const pre = await withCompany(db, p.companyId, async tx => {
      const s = await aiSettings(tx, p.companyId), u = await monthUsage(tx, p.companyId)
      const role = (await tx.query<{ name: string }>('SELECT name FROM role WHERE company_id=$1 AND id=$2', [p.companyId, p.roleId])).rows[0]?.name ?? p.roleId
      const branches = p.branches === 'all' ? 'every branch' : (await tx.query<{ name: string }>('SELECT name FROM branch WHERE company_id=$1 AND id = ANY($2) ORDER BY name', [p.companyId, p.branches])).rows.map(r => r.name).join(', ') || 'no branch'
      return { s, u, role, branches }
    })
    const { s, u } = pre
    const usage = (extra = 0) => ({ used: u.used + extra, cap: s.monthlyTokenCap, month: u.month })
    if (!s.enabled || !s.apiKeyEnc) throw new HttpError(409, 'AI Ask is not turned on for this company. An administrator can turn it on in Settings › Smart Alerts & AI Ask.', 'ai_off')
    const key = openKey(s.apiKeyEnc)
    if (!key) throw new HttpError(409, 'The saved API key can no longer be read. An administrator needs to enter it again in Settings.', 'ai_key')
    const log = (st: string, input: number, output: number, tools: string[], error: string | null) => withCompany(db, p.companyId, tx => tx.query(
      'INSERT INTO ai_usage (company_id, user_id, question, status, input_tokens, output_tokens, tools, error) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [p.companyId, p.userId, b.question, st, input, output, tools, error]))
    if (u.used >= s.monthlyTokenCap) {
      await log('capped', 0, 0, [], null)
      reply.code(409)
      const text = `This month's AI allowance (${s.monthlyTokenCap.toLocaleString('en-US')} tokens) is used up. An administrator can raise the cap in Settings, or wait for next month.`
      return { status: 'capped', code: 'ai_capped', message: text, answer: text, data: null, chart: 'none', tools: [], tokens: { input: 0, output: 0 }, usage: usage() }
    }
    const cookie = req.headers.cookie ?? ''
    try {
      const r = await ask({ withTx: fn => withCompany(db, p.companyId, fn), p, question: b.question, on: today(), roleName: pre.role, branchNames: pre.branches, settings: s, apiKey: key, usedSoFar: u.used,
        inject: async url => { const x = await app.inject({ method: 'GET', url, headers: { cookie } }); let body: unknown = null; try { body = x.json() } catch { /* not JSON */ } return { status: x.statusCode, body } } })
      await log(r.status, r.tokens.input, r.tokens.output, r.tools, null)
      return { ...r, usage: usage(r.tokens.input + r.tokens.output) }
    } catch (e) {
      const msg = aiErrorText(e)
      await log('error', 0, 0, [], msg)
      req.log.warn({ err: (e as Error).message }, 'ai ask failed')
      reply.code(502)
      return { status: 'error', code: 'ai_error', message: msg, answer: msg, data: null, chart: 'none', tools: [], tokens: { input: 0, output: 0 }, usage: usage() }
    }
  })
}
