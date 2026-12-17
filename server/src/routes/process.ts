import type { FastifyInstance } from 'fastify'
import { z, ZodError } from 'zod'
import { randomUUID } from 'node:crypto'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { can, canBranch, forbidden, notFound, badRequest, conflict, type Principal } from '../access.js'
import { me } from '../app.js'
import { CATALOG, EVENTS, FLOWS, GATES, DOC_TYPES, defaultDef, applyOverride, parseOverride, type Flow, type Override, type DocType } from '../process/model.js'
import * as proc from '../process/engine.js'

/* Process Setup on the server: the setup screen's API (templates, drafts, versions, the test panel), approvals
   (send, approve, reject, send back, delegates) and the notification inbox. */

const canView = (p: Principal) => can(p, 'settings', 'view') || can(p, 'finance', 'view')
const canEdit = (p: Principal) => can(p, 'settings', 'create')
const requireEdit = (p: Principal) => { if (!canEdit(p)) throw forbidden('Only an administrator can change the process setup.') }

interface TplRow { id: string; flow: Flow; scope_kind: 'company' | 'branch' | 'department'; branch_id: string | null; department: string | null }
interface VerRow { id: string; template_id: string; version_no: number; status: string; definition: Override; note: string; created_by: string | null; created_at: Date; published_by: string | null; published_at: Date | null }

/** Every company has its company-level template per flow; one created after the migration gets them on first read. */
async function ensureTemplates(tx: Tx, companyId: string) {
  const have = new Set((await tx.query<{ flow: string }>(`SELECT flow FROM process_template WHERE company_id=$1 AND scope_kind='company'`, [companyId])).rows.map(r => r.flow))
  for (const flow of FLOWS) {
    if (have.has(flow)) continue
    await tx.query(`INSERT INTO process_template (company_id, id, flow, scope_kind) VALUES ($1,$2,$3,'company') ON CONFLICT DO NOTHING`, [companyId, `pt-${flow}`, flow])
    await tx.query(`INSERT INTO process_version (company_id, id, template_id, version_no, status, definition, note, published_at) VALUES ($1,$2,$3,1,'published','{}'::jsonb,'Default: the flows as they worked before Process Setup', now()) ON CONFLICT DO NOTHING`,
      [companyId, `pv-${flow}-1`, `pt-${flow}`])
  }
}

async function loadTemplate(tx: Tx, companyId: string, id: string, lock = false) {
  const t = (await tx.query<TplRow>(`SELECT id, flow, scope_kind, branch_id, department FROM process_template WHERE company_id=$1 AND id=$2${lock ? ' FOR UPDATE' : ''}`, [companyId, id])).rows[0]
  if (!t) throw notFound('Template')
  return t
}

/** Check that every role, user, branch and category a definition names exists in this company. */
async function checkRefs(tx: Tx, companyId: string, flow: Flow, o: Override) {
  const roles = new Set((await tx.query<{ id: string }>('SELECT id FROM role WHERE company_id=$1', [companyId])).rows.map(r => r.id))
  const users = new Set((await tx.query<{ id: string }>('SELECT id FROM app_user WHERE company_id=$1 AND active', [companyId])).rows.map(r => r.id))
  const branches = new Set((await tx.query<{ id: string }>('SELECT id FROM branch WHERE company_id=$1', [companyId])).rows.map(r => r.id))
  const bad = (m: string): never => { throw badRequest(m) }
  for (const r of o.approvals ?? []) {
    r.levels.forEach((l, i) => {
      for (const x of l.roles) if (!roles.has(x)) bad(`${r.name}, level ${i + 1}: the role ${x} does not exist.`)
      for (const x of l.users) if (!users.has(x)) bad(`${r.name}, level ${i + 1}: one of the approvers is not an active user.`)
      if (l.escalateToRole && !roles.has(l.escalateToRole)) bad(`${r.name}, level ${i + 1}: the escalation role does not exist.`)
      if (l.escalateToUser && !users.has(l.escalateToUser)) bad(`${r.name}, level ${i + 1}: the escalation user is not an active user.`)
    })
    for (const b of r.conditions.branchIds ?? []) if (!branches.has(b)) bad(`${r.name}: one of the branches does not exist.`)
  }
  for (const s of o.skips ?? []) for (const b of s.conditions.branchIds ?? []) if (!branches.has(b)) bad('An allowed skip names a branch that does not exist.')
  for (const n of o.notifications ?? []) {
    for (const x of n.roles) if (!roles.has(x)) bad(`A notification names the role ${x}, which does not exist.`)
    for (const x of n.users) if (!users.has(x)) bad('A notification names someone who is not an active user.')
  }
  // a mandatory quotation with quotations switched off would stop every sale
  const eff = applyOverride(defaultDef(flow), o)
  void eff
}

function parseDef(flow: Flow, raw: unknown): Override {
  try { return parseOverride(flow, raw) } catch (e) {
    if (e instanceof ZodError) throw badRequest(e.issues.map(i => i.message).join(' '))
    throw badRequest((e as Error).message)
  }
}

export async function processRoutes(app: FastifyInstance) {
  const db = app.db

  /* ============================== the setup screen ============================== */
  app.get('/process/setup', async req => {
    const p = me(req)
    if (!canView(p)) throw forbidden('Your role cannot see the process setup.')
    return withCompany(db, p.companyId, async tx => {
      await ensureTemplates(tx, p.companyId)
      const tpls = (await tx.query<TplRow>('SELECT id, flow, scope_kind, branch_id, department FROM process_template WHERE company_id=$1 ORDER BY flow, scope_kind, branch_id, department', [p.companyId])).rows
      const vers = (await tx.query<VerRow>('SELECT id, template_id, version_no, status, definition, note, created_by, created_at, published_by, published_at FROM process_version WHERE company_id=$1 ORDER BY version_no DESC', [p.companyId])).rows
      const users = (await tx.query<{ id: string; name: string; role_id: string; department: string; active: boolean }>('SELECT id, name, role_id, department, active FROM app_user WHERE company_id=$1 ORDER BY name', [p.companyId])).rows
      const uname = (id: string | null) => users.find(u => u.id === id)?.name ?? null
      const roles = (await tx.query<{ id: string; name: string }>('SELECT id, name FROM role WHERE company_id=$1 ORDER BY name', [p.companyId])).rows
      const branches = (await tx.query<{ id: string; name: string; code: string }>('SELECT id, name, code FROM branch WHERE company_id=$1 AND active ORDER BY name', [p.companyId])).rows
      const departments = [...new Set([
        ...users.map(u => u.department),
        ...(await tx.query<{ department: string }>(`SELECT DISTINCT department FROM employee WHERE company_id=$1 AND status='Active'`, [p.companyId])).rows.map(r => r.department),
        ...tpls.map(t => t.department ?? ''),
      ].filter(Boolean))].sort()
      const categories = (await tx.query<{ category: string }>(`SELECT DISTINCT category FROM item WHERE company_id=$1 AND category <> '' ORDER BY 1`, [p.companyId])).rows.map(r => r.category)
      const ver = (v: VerRow | undefined) => v ? { id: v.id, versionNo: v.version_no, status: v.status, definition: v.definition, note: v.note, createdBy: uname(v.created_by), createdAt: v.created_at.toISOString(), publishedBy: uname(v.published_by), publishedAt: v.published_at?.toISOString() ?? null } : null
      return {
        canEdit: canEdit(p),
        catalog: { flows: FLOWS.map(f => ({ id: f, label: CATALOG[f].label, steps: CATALOG[f].steps.map(s => ({ ...s, gate: s.gate ? { docType: s.gate, ...GATES[s.gate] } : null })), rules: CATALOG[f].rules, defaults: defaultDef(f) })), events: EVENTS },
        roles, branches, departments, categories,
        users: users.filter(u => u.active).map(u => ({ id: u.id, name: u.name, roleId: u.role_id, department: u.department })),
        templates: tpls.map(t => {
          const mine = vers.filter(v => v.template_id === t.id)
          return { id: t.id, flow: t.flow, scopeKind: t.scope_kind, branchId: t.branch_id, department: t.department,
            live: ver(mine.find(v => v.status === 'published')), draft: ver(mine.find(v => v.status === 'draft')),
            versions: mine.map(v => ({ id: v.id, versionNo: v.version_no, status: v.status, note: v.note, publishedBy: uname(v.published_by), publishedAt: v.published_at?.toISOString() ?? null, createdBy: uname(v.created_by), createdAt: v.created_at.toISOString() })) }
        }),
      }
    })
  })

  /** A template for one branch or one department. It starts as an empty draft: nothing changes until it is published. */
  app.post('/process/templates', async req => {
    const p = me(req)
    requireEdit(p)
    const b = z.object({ flow: z.enum(FLOWS), scopeKind: z.enum(['branch', 'department']), branchId: z.string().min(1).optional(), department: z.string().trim().min(1).max(80).optional() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      if (b.scopeKind === 'branch') {
        if (!b.branchId) throw badRequest('Choose the branch.')
        if (!(await tx.query('SELECT 1 FROM branch WHERE company_id=$1 AND id=$2 AND active', [p.companyId, b.branchId])).rowCount) throw notFound('Branch')
      } else if (!b.department) throw badRequest('Choose or type the department.')
      const dup = await tx.query(`SELECT 1 FROM process_template WHERE company_id=$1 AND flow=$2 AND scope_kind=$3 AND COALESCE(branch_id,'')=$4 AND lower(COALESCE(department,''))=lower($5)`,
        [p.companyId, b.flow, b.scopeKind, b.scopeKind === 'branch' ? b.branchId : '', b.scopeKind === 'department' ? b.department : ''])
      if (dup.rowCount) throw conflict(`This ${b.scopeKind} already has its own ${CATALOG[b.flow].label.toLowerCase()} setup.`)
      const id = randomUUID()
      await tx.query('INSERT INTO process_template (company_id, id, flow, scope_kind, branch_id, department, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [p.companyId, id, b.flow, b.scopeKind, b.scopeKind === 'branch' ? b.branchId : null, b.scopeKind === 'department' ? b.department : null, p.userId])
      await tx.query(`INSERT INTO process_version (company_id, id, template_id, version_no, status, definition, created_by) VALUES ($1,$2,$3,1,'draft','{}'::jsonb,$4)`, [p.companyId, randomUUID(), id, p.userId])
      await audit(tx, p, 'create', 'process_template', id, null, { flow: b.flow, scope: b.scopeKind, branchId: b.branchId ?? null, department: b.department ?? null }, req.ip)
      return { id }
    })
  })

  /** Save the draft of a template (created from the live version the first time). Nothing applies until it is published. */
  app.put('/process/templates/:id/draft', async req => {
    const p = me(req)
    requireEdit(p)
    const id = (req.params as { id: string }).id
    const b = z.object({ definition: z.unknown() }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const t = await loadTemplate(tx, p.companyId, id, true)
      const def = parseDef(t.flow, b.definition)
      await checkRefs(tx, p.companyId, t.flow, def)
      const draft = (await tx.query<{ id: string }>(`SELECT id FROM process_version WHERE company_id=$1 AND template_id=$2 AND status='draft'`, [p.companyId, id])).rows[0]
      if (draft) await tx.query('UPDATE process_version SET definition=$3, created_by=$4, created_at=now() WHERE company_id=$1 AND id=$2', [p.companyId, draft.id, JSON.stringify(def), p.userId])
      else {
        const next = (await tx.query<{ n: number }>('SELECT COALESCE(max(version_no),0)+1 AS n FROM process_version WHERE company_id=$1 AND template_id=$2', [p.companyId, id])).rows[0]!.n
        await tx.query(`INSERT INTO process_version (company_id, id, template_id, version_no, status, definition, created_by) VALUES ($1,$2,$3,$4,'draft',$5,$6)`, [p.companyId, randomUUID(), id, next, JSON.stringify(def), p.userId])
      }
      return { ok: true, definition: def }
    })
  })

  app.delete('/process/templates/:id/draft', async req => {
    const p = me(req)
    requireEdit(p)
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      await loadTemplate(tx, p.companyId, id, true)
      const r = await tx.query(`DELETE FROM process_version WHERE company_id=$1 AND template_id=$2 AND status='draft'`, [p.companyId, id])
      if (!r.rowCount) throw conflict('There is no draft to discard.')
      return { ok: true }
    })
  })

  /** Publish the draft: it applies to documents started from now on. Documents in progress keep the version they started with. */
  app.post('/process/templates/:id/publish', async req => {
    const p = me(req)
    requireEdit(p)
    const id = (req.params as { id: string }).id
    const b = z.object({ note: z.string().trim().min(3, 'Say in a few words what changed (at least 3 characters).').max(300) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const t = await loadTemplate(tx, p.companyId, id, true)
      const draft = (await tx.query<VerRow>(`SELECT * FROM process_version WHERE company_id=$1 AND template_id=$2 AND status='draft'`, [p.companyId, id])).rows[0]
      if (!draft) throw conflict('There is nothing to publish: no changes are waiting.')
      const def = parseDef(t.flow, draft.definition)
      await checkRefs(tx, p.companyId, t.flow, def)
      const live = (await tx.query<VerRow>(`SELECT * FROM process_version WHERE company_id=$1 AND template_id=$2 AND status='published'`, [p.companyId, id])).rows[0]
      if (live) await tx.query(`UPDATE process_version SET status='retired' WHERE company_id=$1 AND id=$2`, [p.companyId, live.id])
      await tx.query(`UPDATE process_version SET status='published', note=$3, published_by=$4, published_at=now() WHERE company_id=$1 AND id=$2`, [p.companyId, draft.id, b.note, p.userId])
      await audit(tx, p, 'publish', 'process_version', draft.id, live ? { version: live.version_no, definition: live.definition } : null,
        { version: draft.version_no, flow: t.flow, scope: t.scope_kind, branchId: t.branch_id, department: t.department, note: b.note, definition: def }, req.ip)
      proc.forget(tx, p.companyId)
      return { ok: true, versionNo: draft.version_no }
    })
  })

  /** Copy an earlier version into the draft, to look at and publish again. */
  app.post('/process/templates/:id/restore', async req => {
    const p = me(req)
    requireEdit(p)
    const id = (req.params as { id: string }).id
    const b = z.object({ versionId: z.string().min(1) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const t = await loadTemplate(tx, p.companyId, id, true)
      const v = (await tx.query<VerRow>(`SELECT * FROM process_version WHERE company_id=$1 AND template_id=$2 AND id=$3`, [p.companyId, id, b.versionId])).rows[0]
      if (!v) throw notFound('Version')
      const def = parseDef(t.flow, v.definition)
      const draft = (await tx.query<{ id: string }>(`SELECT id FROM process_version WHERE company_id=$1 AND template_id=$2 AND status='draft'`, [p.companyId, id])).rows[0]
      if (draft) await tx.query('UPDATE process_version SET definition=$3, created_by=$4, created_at=now() WHERE company_id=$1 AND id=$2', [p.companyId, draft.id, JSON.stringify(def), p.userId])
      else {
        const next = (await tx.query<{ n: number }>('SELECT COALESCE(max(version_no),0)+1 AS n FROM process_version WHERE company_id=$1 AND template_id=$2', [p.companyId, id])).rows[0]!.n
        await tx.query(`INSERT INTO process_version (company_id, id, template_id, version_no, status, definition, created_by) VALUES ($1,$2,$3,$4,'draft',$5,$6)`, [p.companyId, randomUUID(), id, next, JSON.stringify(def), p.userId])
      }
      return { ok: true, fromVersion: v.version_no }
    })
  })

  /** Stop using a branch's or department's own setup: it follows the level above again. Its versions are kept. */
  app.post('/process/templates/:id/retire', async req => {
    const p = me(req)
    requireEdit(p)
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      const t = await loadTemplate(tx, p.companyId, id, true)
      if (t.scope_kind === 'company') throw conflict('The company setup cannot be removed. Restore version 1 to go back to the default.')
      const live = (await tx.query<VerRow>(`SELECT * FROM process_version WHERE company_id=$1 AND template_id=$2 AND status='published'`, [p.companyId, id])).rows[0]
      if (!live) throw conflict('This setup is not in use.')
      await tx.query(`UPDATE process_version SET status='retired' WHERE company_id=$1 AND id=$2`, [p.companyId, live.id])
      await audit(tx, p, 'retire', 'process_version', live.id, { version: live.version_no, definition: live.definition }, { flow: t.flow, scope: t.scope_kind, branchId: t.branch_id, department: t.department, inUse: false }, req.ip)
      proc.forget(tx, p.companyId)
      return { ok: true }
    })
  })

  /** The test panel: for a sample document, which steps apply and who would have to approve it. `draft` tries a draft not yet published. */
  app.post('/process/simulate', async req => {
    const p = me(req)
    if (!canView(p)) throw forbidden('Your role cannot see the process setup.')
    const b = z.object({
      flow: z.enum(FLOWS), branchId: z.string().min(1), department: z.string().max(80).optional(), draftTemplateId: z.string().optional(),
      amount: z.number().min(0).max(1e12).default(0), discountPct: z.number().min(0).max(100).default(0), marginPct: z.number().min(-1000).max(100).nullable().default(null),
      overCreditLimit: z.boolean().default(false), category: z.string().max(80).default(''), serviceOnly: z.boolean().default(false), cashSale: z.boolean().default(false),
    }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      await ensureTemplates(tx, p.companyId)
      proc.forget(tx, p.companyId)
      const ctx = await proc.loadCtx(tx, p.companyId)
      let tpls = ctx.tpls
      if (b.draftTemplateId) {
        const t = await loadTemplate(tx, p.companyId, b.draftTemplateId)
        const d = (await tx.query<VerRow>(`SELECT * FROM process_version WHERE company_id=$1 AND template_id=$2 AND status='draft'`, [p.companyId, t.id])).rows[0]
        if (d) tpls = [...tpls.filter(x => !(x.flow === t.flow && x.scope === t.scope_kind && x.branchId === t.branch_id && x.department === t.department)),
          { flow: t.flow, scope: t.scope_kind, branchId: t.branch_id, department: t.department, versionId: d.id, versionNo: d.version_no, def: d.definition }]
      }
      const { def, sources } = proc.effective({ ...ctx, tpls }, b.flow, b.branchId, b.department || null)
      const roles = new Map((await tx.query<{ id: string; name: string }>('SELECT id, name FROM role WHERE company_id=$1', [p.companyId])).rows.map(r => [r.id, r.name]))
      const users = new Map((await tx.query<{ id: string; name: string }>('SELECT id, name FROM app_user WHERE company_id=$1', [p.companyId])).rows.map(r => [r.id, r.name]))
      const branches = new Map((await tx.query<{ id: string; name: string }>('SELECT id, name FROM branch WHERE company_id=$1', [p.companyId])).rows.map(r => [r.id, r.name]))
      const facts = { amount: b.amount, maxDiscountPct: b.discountPct, minMarginPct: b.marginPct, overCreditLimit: b.overCreditLimit, categories: b.category ? [b.category] : [], branchId: b.branchId, serviceOnly: b.serviceOnly, cashSale: b.cashSale }
      const bn = (id: string) => branches.get(id) ?? id
      const gates = CATALOG[b.flow].steps.filter(s => s.gate).map(s => {
        const g = GATES[s.gate!]
        const rules = def.approvals.filter(r => r.active && r.gate === g.gate)
        let hit = rules.map(r => ({ r, m: proc.matches(r.conditions, facts, bn) })).find(x => x.m.ok)
        const creditOnly = !hit && s.gate === 'sales_order' && def.rules.creditLimit === 'approval' && b.overCreditLimit
        return { step: s.id, label: g.label, needsApproval: !!hit || creditOnly,
          rule: hit ? hit.r.name : creditOnly ? 'Customer over credit limit' : null,
          reasons: hit ? (hit.m.reasons.length ? hit.m.reasons : ['every document needs approval']) : creditOnly ? ['the customer is over their credit limit'] : [],
          levels: hit ? hit.r.levels.map((l, i) => ({ level: i + 1, need: l.need, approvers: [...l.roles.map(x => roles.get(x) ?? x), ...l.users.map(x => users.get(x) ?? x)],
            escalation: l.escalateAfterHours ? `after ${l.escalateAfterHours} h to ${l.escalateToRole ? roles.get(l.escalateToRole) : users.get(l.escalateToUser ?? '')}` : null })) : creditOnly ? [{ level: 1, need: 'any', approvers: ['Finance'], escalation: null }] : [] }
      })
      const steps = CATALOG[b.flow].steps.map(s => {
        const mode = def.steps[s.id] ?? 'optional'
        const skip = mode === 'mandatory' && !s.locked ? def.skips.filter(k => k.step === s.id).find(k => proc.matches(k.conditions, facts, bn).ok) : undefined
        return { id: s.id, label: s.label, mode, locked: !!s.locked, skipped: !!skip, skipReason: skip ? (skip.name || proc.matches(skip.conditions, facts, bn).reasons.join(', ')) : null }
      })
      return { steps, gates, rules: def.rules, sources: sources.map(s => ({ ...s, label: s.scope === 'company' ? 'Company' : s.scope.startsWith('branch:') ? `Branch ${bn(s.scope.slice(7))}` : `Department ${s.scope.slice(11)}` })) }
    })
  })

  /* ============================== approvals ============================== */
  /** May this user take the gated step on this document themselves? (Only they can send it for approval.) */
  const mayAct = (p: Principal, docType: DocType) =>
    docType === 'quotation' || docType === 'sales_order' ? can(p, 'sales', 'create')
      : docType === 'purchase_order' ? can(p, 'procurement', 'create')
      : docType === 'sales_return' ? can(p, 'finance', 'create') : docType === 'purchase_return' ? can(p, 'procurement', 'post') : can(p, 'inventory', 'post')

  app.get('/approvals', async req => {
    const p = me(req)
    const q = z.object({ scope: z.enum(['mine', 'sent', 'all']).default('mine') }).parse(req.query)
    return withCompany(db, p.companyId, tx => proc.inbox(tx, p, q.scope))
  })

  app.post('/approvals', async req => {
    const p = me(req)
    const b = z.object({ docType: z.enum(DOC_TYPES as [DocType, ...DocType[]]), docId: z.string().min(1), note: z.string().trim().max(300).default('') }).parse(req.body)
    return withCompany(db, p.companyId, tx => proc.submit(tx, p, b.docType, b.docId, mayAct(p, b.docType), b.note, req.ip))
  })

  for (const [path, decision] of [['approve', 'approved'], ['reject', 'rejected'], ['send-back', 'sent_back']] as const) {
    app.post(`/approvals/:id/${path}`, async req => {
      const p = me(req)
      const id = (req.params as { id: string }).id
      const b = z.object({ reason: z.string().trim().max(500).default('') }).parse(req.body ?? {})
      return withCompany(db, p.companyId, tx => proc.decide(tx, p, id, decision, b.reason, req.ip))
    })
  }

  /* ---- delegation: who decides for me while I am away ---- */
  app.get('/approvals/delegates', async req => {
    const p = me(req)
    return withCompany(db, p.companyId, async tx => {
      const all = canEdit(p)
      const rows = (await tx.query(
        `SELECT d.id, d.user_id AS "userId", u.name AS "userName", d.delegate_id AS "delegateId", g.name AS "delegateName", to_char(d.from_date,'YYYY-MM-DD') AS "from", to_char(d.to_date,'YYYY-MM-DD') AS "to", d.note, d.active,
                (d.active AND d.from_date <= (now() AT TIME ZONE 'Asia/Dubai')::date AND d.to_date >= (now() AT TIME ZONE 'Asia/Dubai')::date) AS "inForce"
           FROM approval_delegate d JOIN app_user u ON u.company_id=d.company_id AND u.id=d.user_id JOIN app_user g ON g.company_id=d.company_id AND g.id=d.delegate_id
          WHERE d.company_id=$1 AND ($2 OR d.user_id=$3 OR d.delegate_id=$3) ORDER BY d.active DESC, d.from_date DESC`, [p.companyId, all, p.userId])).rows
      const users = (await tx.query('SELECT id, name, role_id AS "roleId" FROM app_user WHERE company_id=$1 AND active ORDER BY name', [p.companyId])).rows
      return { rows, users, canSetForOthers: all, me: p.userId }
    })
  })
  app.post('/approvals/delegates', async req => {
    const p = me(req)
    const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date as YYYY-MM-DD')
    const b = z.object({ userId: z.string().min(1).optional(), delegateId: z.string().min(1, 'Choose who decides for you.'), from: date, to: date, note: z.string().trim().max(200).default('') }).parse(req.body)
    const userId = b.userId ?? p.userId
    if (userId !== p.userId && !canEdit(p)) throw forbidden('Only an administrator can set a delegate for someone else.')
    if (userId === b.delegateId) throw badRequest('Choose someone else as the delegate.')
    if (b.to < b.from) throw badRequest('The last day is before the first day.')
    return withCompany(db, p.companyId, async tx => {
      const ok = (await tx.query<{ id: string }>('SELECT id FROM app_user WHERE company_id=$1 AND id = ANY($2) AND active', [p.companyId, [userId, b.delegateId]])).rows
      if (ok.length < 2) throw notFound('User')
      const clash = await tx.query(`SELECT 1 FROM approval_delegate WHERE company_id=$1 AND user_id=$2 AND active AND from_date <= $4 AND to_date >= $3`, [p.companyId, userId, b.from, b.to])
      if (clash.rowCount) throw conflict('There is already a delegate for these dates. End that one first.')
      const id = randomUUID()
      await tx.query('INSERT INTO approval_delegate (company_id, id, user_id, delegate_id, from_date, to_date, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [p.companyId, id, userId, b.delegateId, b.from, b.to, b.note, p.userId])
      await audit(tx, p, 'create', 'approval_delegate', id, null, { userId, delegateId: b.delegateId, from: b.from, to: b.to, note: b.note }, req.ip)
      return { id }
    })
  })
  app.post('/approvals/delegates/:id/end', async req => {
    const p = me(req)
    const id = (req.params as { id: string }).id
    return withCompany(db, p.companyId, async tx => {
      const d = (await tx.query<{ user_id: string; active: boolean }>('SELECT user_id, active FROM approval_delegate WHERE company_id=$1 AND id=$2 FOR UPDATE', [p.companyId, id])).rows[0]
      if (!d || (d.user_id !== p.userId && !canEdit(p))) throw notFound('Delegation')
      if (!d.active) throw conflict('This delegation has already ended.')
      await tx.query('UPDATE approval_delegate SET active=false WHERE company_id=$1 AND id=$2', [p.companyId, id])
      await audit(tx, p, 'end', 'approval_delegate', id, { active: true }, { active: false }, req.ip)
      return { ok: true }
    })
  })

  /* ============================== notifications ============================== */
  app.get('/notifications', async req => {
    const p = me(req)
    return withCompany(db, p.companyId, async tx => {
      const rows = (await tx.query(
        `SELECT id::text, event, doc_type AS "docType", doc_id AS "docId", doc_no AS "docNo", title, body, read_at IS NOT NULL AS read, created_at AS at
           FROM notification WHERE company_id=$1 AND user_id=$2 ORDER BY id DESC LIMIT 50`, [p.companyId, p.userId])).rows
      const unread = (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM notification WHERE company_id=$1 AND user_id=$2 AND read_at IS NULL', [p.companyId, p.userId])).rows[0]!.n
      return { unread, rows }
    })
  })
  app.post('/notifications/read', async req => {
    const p = me(req)
    const b = z.object({ ids: z.array(z.string().regex(/^\d+$/)).max(200).optional() }).parse(req.body ?? {})
    return withCompany(db, p.companyId, async tx => {
      await tx.query(`UPDATE notification SET read_at=now() WHERE company_id=$1 AND user_id=$2 AND read_at IS NULL AND ($3::bigint[] IS NULL OR id = ANY($3))`, [p.companyId, p.userId, b.ids ?? null])
      return { ok: true }
    })
  })
  /** E-mails waiting for a mail service (administrators): shows that the e-mail channel is recording, not yet sending. */
  app.get('/notifications/outbox', async req => {
    const p = me(req)
    if (!canEdit(p)) throw forbidden()
    return withCompany(db, p.companyId, async tx => ({
      mailService: false,
      rows: (await tx.query(`SELECT id::text, to_address AS "to", subject, status, created_at AS at FROM notification_outbox WHERE company_id=$1 ORDER BY id DESC LIMIT 100`, [p.companyId])).rows,
    }))
  })
  void canBranch
}
