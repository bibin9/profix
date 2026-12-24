import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { withCompany, type Tx } from '../db.js'
import { audit } from '../audit.js'
import { badRequest, can, conflict, forbidden, requirePerm, type Principal } from '../access.js'
import { today } from '../stock.js'
import { me } from '../app.js'
import { crmVisible, ownerFor, userByName, type Owner } from '../crmAccess.js'
import { setConsent } from '../messages.js'
import { LeadIn, activityById, addLead, checkLead, leadById, ownerOf, requireUnmerged, sameLead, seen, similarTo, type Lead } from './crmplus.js'

/* Working on many leads at once (CRM stage 1): looking for a double before saving, bringing leads in from a sheet with
   every row checked first, changing the owner, status or campaign of the ticked leads, and merging two that are the same. */
const LEAD_BATCH = 500
const SOURCES = ['Website', 'Referral', 'Exhibition', 'Cold call', 'Email campaign', 'WhatsApp', 'Walk-in', 'Social media', 'Partner']
const edit = (p: Principal) => { if (!can(p, 'crm', 'create')) throw forbidden('Your role cannot change CRM records.') }
/** Work that is undone on its own when it is refused, so the rest of the batch goes on. */
async function attempt<T>(tx: Tx, work: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  await tx.query('SAVEPOINT one')
  try {
    const value = await work()
    await tx.query('RELEASE SAVEPOINT one')
    return { ok: true, value }
  } catch (e) {
    await tx.query('ROLLBACK TO SAVEPOINT one')
    const x = e as { status?: number; message?: string; issues?: { message: string }[] }
    if (x.issues) return { ok: false, error: [...new Set(x.issues.map(i => i.message))].join(' ') }
    if (!x.status || x.status >= 500) throw e
    return { ok: false, error: x.message ?? 'Not saved.' }
  }
}

const Row = z.object({ line: z.number().int(), values: z.record(z.string(), z.string().max(2000)) })
/** One row of the sheet as a lead; what cannot be read is said in words. */
async function rowToLead(tx: Tx, p: Principal, v: Record<string, string>) {
  const g = (k: string) => (v[k] ?? '').trim(), errors: string[] = []
  const one = (k: string, label: string, list: readonly string[], or: string) => {
    if (!g(k)) return or
    const hit = list.find(x => x.toLowerCase() === g(k).toLowerCase())
    if (!hit) errors.push(`${label} "${g(k)}" is not one of ${list.join(', ')}.`)
    return hit ?? or
  }
  const source = one('source', 'Source', SOURCES, 'Website'), rating = one('rating', 'Rating', ['Hot', 'Warm', 'Cold'], 'Warm')
  const type = one('partyType', 'Type', ['Company', 'Individual'], 'Company').toLowerCase()
  const value = Number(g('estValue').replace(/^(aed|dhs?)\.?\s*/i, '').replace(/,/g, '') || 0)
  if (!Number.isFinite(value) || value < 0) errors.push(`Estimated value "${g('estValue')}" is not an amount.`)
  let ownerId: string | undefined, branchId: string | undefined, campaignId: string | undefined
  if (g('owner')) {
    const u = g('owner').includes('@') ? (await tx.query<{ id: string }>('SELECT id FROM app_user WHERE company_id=$1 AND active AND lower(email)=lower($2)', [p.companyId, g('owner')])).rows[0] : await userByName(tx, p.companyId, g('owner'))
    if (u) ownerId = u.id; else errors.push(`Owner "${g('owner')}" is not one user. Write the full name or the email.`)
  }
  if (g('branch')) {
    const b = (await tx.query<{ id: string }>('SELECT id FROM branch WHERE company_id=$1 AND (lower(name)=lower($2) OR lower(code)=lower($2) OR lower(id)=lower($2)) LIMIT 1', [p.companyId, g('branch')])).rows[0]
    if (b) branchId = b.id; else errors.push(`Branch "${g('branch')}" is not one of your branches.`)
  }
  if (g('campaign')) {
    const c = (await tx.query<{ id: string }>('SELECT id FROM crm_campaign WHERE company_id=$1 AND (lower(name)=lower($2) OR lower(doc_no)=lower($2)) LIMIT 1', [p.companyId, g('campaign')])).rows[0]
    if (c) campaignId = c.id; else errors.push(`Campaign "${g('campaign')}" is not on the list.`)
  }
  const items: { sku: string; qty: number }[] = []
  for (const part of g('products').split(/[;,\n]/).map(x => x.trim()).filter(Boolean)) {
    const it = (await tx.query<{ sku: string }>('SELECT sku FROM item WHERE company_id=$1 AND (lower(sku)=lower($2) OR lower(name)=lower($2)) LIMIT 1', [p.companyId, part])).rows[0]
    if (!it) errors.push(`Product "${part}" is not on the item list.`); else if (!items.some(i => i.sku === it.sku)) items.push({ sku: it.sku, qty: 1 })
  }
  const name = g('name') || g('company')
  return { errors, body: { name, company: g('company'), designation: g('designation'), email: g('email'), phone: g('phone'), city: g('city'), industry: g('industry'), source, rating, partyType: type, trn: g('trn').replace(/[\s-]/g, ''),
    estValue: Number.isFinite(value) ? value : 0, notes: g('notes') || null, ownerId, branchId, campaignId, items,
    ...(g('optIn') ? { optIn: one('optIn', 'Agreed to marketing', ['Yes', 'No'], 'No') === 'Yes' } : {}) } }
}

/** The details that can be taken from the other lead when two are merged. */
const FIELDS = { name: 'name', company: 'company', designation: 'designation', email: 'email', phone: 'phone', city: 'city', industry: 'industry', source: 'source', rating: 'rating', estValue: 'est_value', campaignId: 'campaign_id', trn: 'trn', notes: 'notes' } as const
type Field = keyof typeof FIELDS

export async function leadToolRoutes(app: FastifyInstance) {
  const db = app.db

  /** While a lead is typed: what would stop it, and what looks like it. Nothing is saved. */
  app.post('/leads/check', async req => {
    const p = me(req); edit(p)
    const b = z.object({ id: z.string().nullish(), company: z.string().max(160).default(''), email: z.string().trim().max(120).default(''), phone: z.string().trim().max(40).default(''), trn: z.string().trim().max(20).default('') }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const id = b.id && await crmVisible(tx, p, 'crm_lead', b.id) ? b.id : undefined
      return { stop: await sameLead(tx, p, b, id, id ? await leadById(tx, p.companyId, id) : null) || null, similar: await similarTo(tx, p, b, id) }
    })
  })

  /** A sheet of leads: every row is checked as a new lead would be, against the leads here and the rows above it. Saved only when asked; a row with an error is left out. */
  app.post('/leads/import', { bodyLimit: 8 * 1024 * 1024 }, async req => {
    const p = me(req); edit(p)
    const b = z.object({ rows: z.array(Row).min(1, 'There are no rows to bring in.').max(LEAD_BATCH, `Bring in up to ${LEAD_BATCH} rows at a time.`), save: z.boolean().default(false) }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const rows: { line: number; ok: boolean; label: string; errors: string[]; notes: string[]; no?: string }[] = []
      const given = new Map<string, number>()
      await tx.query('SAVEPOINT sheet')
      for (const r of b.rows) {
        const { errors, body } = await rowToLead(tx, p, r.values)
        const label = [body.name, body.company].filter((x, i, a) => x && a.indexOf(x) === i).join(', ') || `Row ${r.line}`
        const x = await attempt(tx, async () => { const l = LeadIn.parse(body); const similar = await similarTo(tx, p, l); if (errors.length) { await checkLead(tx, p, l); return { similar, lead: null } } return { similar, lead: await addLead(tx, p, l, req.ip, { importRow: r.line }) } })
        // a double of a row above is named by its row: the number it would get is not real until the sheet is saved
        if (!x.ok) errors.push(x.error.replace(/ is already lead (\S+) /, (m, no: string) => (given.has(no) ? ` is the same as row ${given.get(no)} ` : m)))
        else if (x.value.lead) given.set(x.value.lead.no, r.line)
        rows.push({ line: r.line, ok: !errors.length, label, errors: [...new Set(errors)], notes: x.ok ? x.value.similar.map(s => `Looks like ${s.label}.`.replace(/^Looks like (\S+) /, (m, no: string) => (given.has(no) ? `Looks like row ${given.get(no)}: ` : m))) : [], ...(b.save && x.ok && x.value.lead ? { no: x.value.lead.no } : {}) })
      }
      if (!b.save) await tx.query('ROLLBACK TO SAVEPOINT sheet')
      else await audit(tx, p, 'import', 'lead', 'import', null, { rows: rows.length, added: rows.filter(r => r.ok).length }, req.ip)
      return { rows, added: b.save ? rows.filter(r => r.ok).length : 0 }
    })
  })

  /** The ticked activities go to someone else, each with its own history line; one that is done or cancelled stays where it is. */
  app.post('/activities/hand-over', async req => {
    const p = me(req); edit(p)
    const b = z.object({ ids: z.array(z.string()).min(1, 'Tick at least one activity.').max(LEAD_BATCH), ownerId: z.string().min(1, 'Choose who takes them over.'), reason: z.string().trim().max(300).default('') }).parse(req.body)
    return withCompany(db, p.companyId, async tx => {
      const out: { id: string; ok: boolean; name?: string; error?: string }[] = []
      for (const id of [...new Set(b.ids)]) {
        let name = ''
        const r = await attempt(tx, async () => {
          const a = await seen(tx, p, 'crm_activity', id, 'Activity', activityById); name = `${a.no} ${a.subject}`
          if (a.status !== 'Open') throw conflict(`${a.no} is already ${a.status.toLowerCase()}.`)
          const owner = await ownerFor(tx, p, { ownerId: b.ownerId }, ownerOf(a))
          if (owner.id === a.ownerId) throw conflict(`${a.no} is already with ${owner.name}.`)
          // the new owner gets the reminder afresh, and time before the manager is told
          await tx.query('UPDATE crm_activity SET owner=$3, owner_id=$4, reminded_at=NULL, escalated_on=NULL, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, id, owner.name, owner.id])
          await audit(tx, p, 'hand_over', 'activity', id, { owner: a.owner }, { owner: owner.name, reason: b.reason || undefined }, req.ip)
        })
        out.push(r.ok ? { id, ok: true, name } : { id, ok: false, name, error: r.error })
      }
      return out
    })
  })

  /** The same change on the ticked leads; each is saved or refused on its own, with the reason. */
  app.post('/leads/bulk', async req => {
    const p = me(req); edit(p)
    const b = z.object({ ids: z.array(z.string()).min(1, 'Tick at least one lead.').max(LEAD_BATCH), ownerId: z.string().optional(), status: z.enum(['New', 'Contacted', 'Qualified', 'Unqualified']).optional(), reason: z.string().trim().max(300).default(''), campaignId: z.string().nullish() }).parse(req.body)
    if (!b.ownerId && !b.status && b.campaignId === undefined) throw badRequest('Choose what to change.')
    if (b.status === 'Unqualified' && !b.reason) throw badRequest('Say why the leads are not qualified.')
    return withCompany(db, p.companyId, async tx => {
      if (b.campaignId && !(await tx.query('SELECT 1 FROM crm_campaign WHERE company_id=$1 AND id=$2', [p.companyId, b.campaignId])).rowCount) throw badRequest('Choose the campaign.')
      const out: { id: string; ok: boolean; name?: string; error?: string }[] = []
      for (const id of [...new Set(b.ids)]) {
        let name = ''
        const r = await attempt(tx, async () => {
          const l = await seen(tx, p, 'crm_lead', id, 'Lead', leadById); name = `${l.no} ${l.name}`
          requireUnmerged(l)
          if (l.status === 'Converted') throw conflict(`${l.no} has been converted.`)
          const owner: Owner = b.ownerId ? await ownerFor(tx, p, { ownerId: b.ownerId }, ownerOf(l)) : ownerOf(l)
          const status = b.status ?? l.status
          await tx.query(`UPDATE crm_lead SET owner=$3, owner_id=$4, assigned_by=CASE WHEN $4 IS DISTINCT FROM owner_id THEN NULL ELSE assigned_by END, status=$5, disqualify_reason=CASE WHEN $5='Unqualified' THEN COALESCE($6, disqualify_reason) END, campaign_id=$7, version=version+1 WHERE company_id=$1 AND id=$2`,
            [p.companyId, id, owner.name, owner.id, status, b.status === 'Unqualified' ? b.reason : null, b.campaignId === undefined ? l.campaignId : b.campaignId || null])
          // the open follow-ups go with the lead to its new owner
          if (owner.id !== l.ownerId) await tx.query(`UPDATE crm_activity SET owner=$3, owner_id=$4, version=version+1 WHERE company_id=$1 AND rel_kind='lead' AND rel_id=$2 AND status='Open' AND owner_id IS NOT DISTINCT FROM $5`, [p.companyId, id, owner.name, owner.id, l.ownerId])
          await audit(tx, p, 'update', 'lead', id, { owner: l.owner, status: l.status, campaignId: l.campaignId }, { owner: owner.name, status, campaignId: b.campaignId === undefined ? l.campaignId : b.campaignId, reason: b.reason || undefined, together: b.ids.length }, req.ip)
        })
        out.push(r.ok ? { id, ok: true, name } : { id, ok: false, name, error: r.error })
      }
      return out
    })
  })

  /**
   * Two leads that are one person or company: this one stays, the other goes into it. Empty details are filled from the
   * other, `take` names the ones to take from it instead, its follow-ups, calls and products move here, and its number finds this lead.
   */
  app.post('/leads/:id/merge', async req => {
    const p = me(req)
    requirePerm(p, 'crm', 'post')
    const { id } = req.params as { id: string }
    const b = z.object({ from: z.string().min(1, 'Choose the other lead.'), take: z.array(z.enum(Object.keys(FIELDS) as [Field, ...Field[]])).default([]) }).parse(req.body)
    if (b.from === id) throw badRequest('Choose another lead to merge into this one.')
    return withCompany(db, p.companyId, async tx => {
      await tx.query('SELECT 1 FROM crm_lead WHERE company_id=$1 AND id = ANY($2) ORDER BY id FOR UPDATE', [p.companyId, [id, b.from]])
      const keep = await seen(tx, p, 'crm_lead', id, 'Lead', leadById), gone = await seen(tx, p, 'crm_lead', b.from, 'Lead', leadById)
      for (const l of [keep, gone]) { requireUnmerged(l); if (l.status === 'Converted') throw conflict(`${l.no} has been converted, so it cannot be merged.`) }
      const val = (l: Lead, f: Field) => l[f] ?? null
      const none = (x: unknown) => x === null || x === '' || x === 0
      const next = Object.fromEntries((Object.keys(FIELDS) as Field[]).map(f => {
        if (f === 'notes') return [f, b.take.includes(f) ? val(gone, f) : [keep.notes, gone.notes].filter((x, i, a) => x && a.indexOf(x) === i).join('\n').slice(0, 2000) || null]
        return [f, !none(val(gone, f)) && (b.take.includes(f) || none(val(keep, f))) ? val(gone, f) : val(keep, f)]
      })) as Record<Field, string | number | null>
      // the further of the two statuses, so a qualified lead does not go back to new
      const rank = ['Unqualified', 'New', 'Contacted', 'Qualified'], status = rank.indexOf(gone.status) > rank.indexOf(keep.status) ? gone.status : keep.status
      const t = today()
      await tx.query('UPDATE crm_lead SET merged_into=$3, merged_on=$4, merged_by=$5, version=version+1 WHERE company_id=$1 AND id=$2', [p.companyId, gone.id, id, t, p.userId])
      // leads merged into the other one earlier now lead here too
      await tx.query('UPDATE crm_lead SET merged_into=$3 WHERE company_id=$1 AND merged_into=$2', [p.companyId, gone.id, id])
      const keys = Object.keys(FIELDS) as Field[]
      await tx.query(`UPDATE crm_lead SET ${keys.map((f, i) => `${FIELDS[f]}=$${i + 6}`).join(', ')}, status=$3, disqualify_reason=CASE WHEN $3='Unqualified' THEN disqualify_reason END, created=LEAST(created, $4::date), last_activity=GREATEST(last_activity, $5::date), version=version+1 WHERE company_id=$1 AND id=$2`,
        [p.companyId, id, status, (gone as unknown as { created: string }).created, gone.lastActivity, ...keys.map(f => next[f])])
      const moved = (await tx.query(`UPDATE crm_activity SET rel_id=$3, version=version+1 WHERE company_id=$1 AND rel_kind='lead' AND rel_id=$2`, [p.companyId, gone.id, id])).rowCount ?? 0
      await tx.query('UPDATE crm_message SET lead_id=$3 WHERE company_id=$1 AND lead_id=$2', [p.companyId, gone.id, id])
      // one of them asked us to stop: so did the lead that stays
      if (gone.optedOut) await setConsent(tx, p.companyId, { kind: 'lead', id }, false, `Asked to stop as lead ${gone.no}`, p.userId)
      else if (gone.optIn && !keep.optedOut) await setConsent(tx, p.companyId, { kind: 'lead', id }, true, `Agreed as lead ${gone.no}`, p.userId)
      let n = keep.items.length
      for (const i of gone.items) if (!keep.items.some(k => k.sku === i.sku)) await tx.query('INSERT INTO crm_lead_item (company_id, lead_id, line_no, sku, qty, note) VALUES ($1,$2,$3,$4,$5,$6)', [p.companyId, id, ++n, i.sku, i.qty, i.note])
      await audit(tx, p, 'merge', 'lead', id, { no: keep.no, name: keep.name, email: keep.email, phone: keep.phone, company: keep.company }, { mergedNo: gone.no, took: b.take, activitiesMoved: moved, other: gone }, req.ip)
      await audit(tx, p, 'merged_into', 'lead', gone.id, { status: gone.status }, { into: keep.no }, req.ip)
      return leadById(tx, p.companyId, id)
    })
  })
}
