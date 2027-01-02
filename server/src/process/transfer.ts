import { z } from 'zod'
import type { Tx } from '../db.js'
import { badRequest } from '../access.js'
import { CATALOG, FLOWS, isGroup, parseOverride, type Cond, type FieldId, type Flow, type Group, type Override, type Test } from './model.js'
import { checkRefs, parseDef, type TplRow } from './versions.js'
import { withArticle } from '../orderWords.js'

/* Workflow Studio: a setup version as a file, and a file read back as a setup. The file names what the rules point at (roles,
   people, branches and so on), so another company, or this one later, can match them. Reading a file saves nothing: the
   screen shows it as changes, for someone to check, save and publish like any other. */

export const KINDS = ['role', 'user', 'group', 'branch', 'warehouse', 'party', 'partyGroup', 'link'] as const
export type Kind = typeof KINDS[number]
const LIST: Record<Kind, string> = {
  role: 'SELECT id, name FROM role WHERE company_id=$1',
  user: 'SELECT id, name FROM app_user WHERE company_id=$1',
  group: 'SELECT id, name FROM approver_group WHERE company_id=$1',
  branch: 'SELECT id, name FROM branch WHERE company_id=$1',
  warehouse: 'SELECT id, name FROM warehouse WHERE company_id=$1',
  party: 'SELECT id, name FROM party WHERE company_id=$1',
  partyGroup: 'SELECT id, name FROM customer_group WHERE company_id=$1',
  // only the name goes into a file: never the address or the key
  link: 'SELECT id, name FROM outside_link WHERE company_id=$1',
}
/** The people and approver groups a rule may still be given to. */
const USABLE: Partial<Record<Kind, string>> = { user: ' AND active', group: ' AND active' }
const TEST_KIND: Partial<Record<FieldId, Kind>> = { makerRole: 'role', branch: 'branch', warehouse: 'warehouse', party: 'party', partyGroup: 'partyGroup' }

/** Every id a setup points at, passed through `to`: another id takes its place, and null leaves it out. */
export function mapRefs(o: Override, to: (kind: Kind, id: string, where: string) => string | null): Override {
  const list = (kind: Kind, ids: string[], where: string) => [...new Set(ids.map(id => to(kind, id, where)).filter((x): x is string => !!x))]
  const cond = (c: Cond, where: string): Cond => c.branchIds ? { ...c, branchIds: list('branch', c.branchIds, where) } : c
  const test = (t: Test, where: string): Test => { const k = TEST_KIND[t.field]; return k && t.values ? { ...t, values: list(k, t.values, where) } : t }
  const group = (g: Group, where: string): Group => ({ ...g, items: g.items.map(x => isGroup(x) ? group(x, where) : test(x, where)) })
  return {
    ...o,
    ...(o.approvals ? { approvals: o.approvals.map(r => ({ ...r, conditions: cond(r.conditions, r.name), ...(r.when ? { when: group(r.when, r.name) } : {}), levels: r.levels.map(l => {
      const { escalateToRole: er, escalateToUser: eu, ...rest } = l
      const role = er ? to('role', er, r.name) : null, user = eu ? to('user', eu, r.name) : null
      return { ...rest, roles: list('role', l.roles, r.name), users: list('user', l.users, r.name), ...(l.groups ? { groups: list('group', l.groups, r.name) } : {}), ...(role ? { escalateToRole: role } : {}), ...(user ? { escalateToUser: user } : {}) }
    }) })) } : {}),
    ...(o.skips ? { skips: o.skips.map(s => ({ ...s, conditions: cond(s.conditions, s.name || 'Allowed skip') })) } : {}),
    ...(o.automations ? { automations: o.automations.flatMap(x => { const link = x.link ? to('link', x.link, x.title) : undefined; return link === null ? [] : [{ ...x, ...(link ? { link } : {}), roles: list('role', x.roles, x.title), users: list('user', x.users, x.title), groups: list('group', x.groups, x.title),
      ...(x.branchIds ? { branchIds: list('branch', x.branchIds, x.title) } : {}), ...(x.partyIds ? { partyIds: list('party', x.partyIds, x.title) } : {}) }] }) } : {}),
    ...(o.notifications ? { notifications: o.notifications.map(n => ({ ...n, roles: list('role', n.roles, 'Notifications'), users: list('user', n.users, 'Notifications') })) } : {}),
  }
}

export const FORMAT = 'profix-workflow'
export const FileZ = z.object({
  format: z.literal(FORMAT), formatVersion: z.literal(1), flow: z.enum(FLOWS), scope: z.enum(['company', 'branch', 'department']), versionNo: z.number().int().min(1), exportedAt: z.iso.datetime(),
  definition: z.unknown(),
  names: z.partialRecord(z.enum(KINDS), z.record(z.string().min(1).max(120), z.string().max(200))),
}).strict()
export type WorkflowFile = z.infer<typeof FileZ>

/** One version as a file. It holds the setup and the names it points at: no documents, no e-mail addresses, nothing else. */
export async function exportVersion(tx: Tx, companyId: string, t: TplRow, v: { version_no: number; definition: Override }): Promise<WorkflowFile> {
  const used = new Map<Kind, Set<string>>()
  mapRefs(v.definition, (k, id) => { used.set(k, (used.get(k) ?? new Set()).add(id)); return id })
  const names: WorkflowFile['names'] = {}
  for (const [k, ids] of used) names[k] = Object.fromEntries((await tx.query<{ id: string; name: string }>(`${LIST[k]} AND id = ANY($2) ORDER BY name, id`, [companyId, [...ids]])).rows.map(r => [r.id, r.name]))
  return { format: FORMAT, formatVersion: 1, flow: t.flow, scope: t.scope_kind, versionNo: v.version_no, exportedAt: new Date().toISOString(), definition: v.definition, names }
}

export interface Unmatched { kind: Kind; id: string; name: string; where: string[]; /** a likely one here, for the person to confirm */ suggest: string | null }

/**
 * Read a file for one setup. What it points at is matched to this company: the same record by id and name, or else the only
 * one with that name. What cannot be matched comes back in `missing` until `choose` says what to use, or '' to leave it out.
 */
export async function readFile(tx: Tx, companyId: string, t: TplRow, raw: unknown, choose: Record<string, string>) {
  const read = FileZ.safeParse(raw)
  if (!read.success) throw badRequest('This is not a workflow file from PROfixs, or it was changed after it was exported.')
  const f = read.data
  if (f.flow !== t.flow) throw badRequest(`This file holds ${withArticle(label(f.flow))} workflow. Open ${label(f.flow)} and import it there.`)
  let def: Override
  try { def = parseOverride(t.flow, f.definition) } catch { throw badRequest('This is not a workflow file from PROfixs, or it was changed after it was exported.') }
  const notes: string[] = []
  // the order of documents belongs to the company or a branch, not to a department
  if (t.scope_kind === 'department' && (def.rules?.saleOrder || def.rules?.buyOrder)) {
    const { saleOrder: _s, buyOrder: _b, ...rules } = def.rules
    void _s; void _b
    def = { ...def, rules }
    notes.push('The order of documents was left out: it is set for the company or a branch, not for a department.')
  }
  const here = new Map<Kind, { id: string; name: string }[]>()
  const kinds = new Set<Kind>(); mapRefs(def, (k, id) => { kinds.add(k); return id })
  for (const k of kinds) here.set(k, (await tx.query<{ id: string; name: string }>(LIST[k] + (USABLE[k] ?? ''), [companyId])).rows)
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
  const missing = new Map<string, Unmatched>(), byName = new Map<string, { kind: Kind; name: string }>()
  const out = mapRefs(def, (k, id, where) => {
    const rows = here.get(k)!, name = f.names[k]?.[id] ?? '', key = `${k}:${id}`
    if (Object.hasOwn(choose, key)) {
      const c = choose[key]!
      if (!c) return null
      if (!rows.some(r => r.id === c)) throw badRequest('One of the choices does not exist in this company.')
      return c
    }
    if (name && rows.some(r => r.id === id && same(r.name, name))) return id
    const named = name ? rows.filter(r => same(r.name, name)) : []
    if (named.length === 1) { byName.set(key, { kind: k, name }); return named[0]!.id }
    const m = missing.get(key) ?? { kind: k, id, name: name || id, where: [], suggest: rows.some(r => r.id === id) ? id : null }
    if (!m.where.includes(where)) m.where.push(where)
    missing.set(key, m)
    return id
  })
  const from = { flow: f.flow, scope: f.scope, versionNo: f.versionNo, exportedAt: f.exportedAt }
  if (missing.size) return { definition: null, missing: [...missing.values()], matched: [...byName.values()], notes, from }
  const ready = parseDef(t.flow, out)
  await checkRefs(tx, companyId, t.flow, ready)
  return { definition: ready, missing: [], matched: [...byName.values()], notes, from }
}
const label = (f: Flow) => CATALOG[f].label
