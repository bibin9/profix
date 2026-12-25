/* Puts Workflow Studio back to how a fresh company has it, through the screens' own calls, after a test run that changed it:
   schedules stopped, drafts dropped, branch and department setups retired, each company flow back to version 1 as a new
   version, delegates ended, links to outside systems removed, the calendar and approver groups back. Documents, approvals and
   the audit trail stay. Prints one line a flow with its version before and after, and stops with an error if anything is
   still different from the fresh company.
     npx tsx e2e-server/put-back.ts http://localhost:4100 fresh.json          compares with (and repairs towards) fresh.json
     npx tsx e2e-server/put-back.ts http://localhost:4100 fresh.json --save   writes fresh.json from a fresh company */
import { readFileSync, writeFileSync } from 'node:fs'

const [base = 'http://localhost:4100', file = 'fresh.json', save] = process.argv.slice(2)
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(base)) throw new Error('Only for a server on this machine.')
type Ver = { id: string; versionNo: number; definition: unknown; publishAt: string | null } | null
type Tpl = { id: string; flow: string; scopeKind: string; branchId: string | null; department: string | null; live: Ver; draft: Ver; versions: { id: string; versionNo: number }[] }
type Holiday = { name: string; from: string; to: string; branchId: string | null }
type Setup = {
  templates: Tpl[]; links: { id: string }[]; groups: { id: string; name: string; active: boolean; members: string[] }[]
  calendar: { active: boolean; version: number; hours: unknown; branches: { branchId: string; hours: unknown }[]; holidays: Holiday[] }
  branches: { id: string; managerId: string | null }[]; heads: { department: string; userId: string }[]; users: { id: string; name: string; department: string; managerId: string | null }[]
}
let cookie = ''
const call = async (method: string, url: string, data?: object) => {
  const r = await fetch(base + url, { method, headers: { 'x-requested-with': 'profix', cookie, ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined })
  const text = await r.text(); if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${text.slice(0, 300)}`)
  return { r, body: text ? JSON.parse(text) : null }
}
const signIn = async (who: string) => {
  cookie = ''
  const { r } = await call('POST', '/api/auth/login', { email: `${who}@marwacoast.example`, password: 'Profix-e2e-2026' })
  cookie = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
}
const setup = async () => (await call('GET', '/api/process/setup')).body as Setup
/** The settings alone: no version numbers, dates or the people who saved them; people by name, as their ids differ in every database. */
const plain = (s: Setup) => { const who = (id: string | null) => s.users.find(u => u.id === id)?.name ?? null; return {
  company: Object.fromEntries(s.templates.filter(t => t.scopeKind === 'company').map(t => [t.flow, t.live?.definition ?? {}])),
  own: s.templates.filter(t => t.scopeKind !== 'company' && t.live).map(t => t.flow), drafts: s.templates.filter(t => t.draft).map(t => t.flow), links: s.links.length,
  groups: s.groups.filter(g => g.active).map(g => ({ name: g.name, members: g.members.map(who).sort() })),
  calendar: { active: s.calendar.active, hours: s.calendar.hours, branches: s.calendar.branches.map(b => ({ branchId: b.branchId, hours: b.hours })), holidays: s.calendar.holidays.map(h => ({ name: h.name, from: h.from, to: h.to, branchId: h.branchId })) },
  branches: s.branches.map(b => ({ id: b.id, manager: who(b.managerId) })).sort((a, b) => a.id.localeCompare(b.id)), heads: s.heads.map(h => ({ department: h.department, head: who(h.userId) })),
  users: s.users.map(u => ({ name: u.name, department: u.department, manager: who(u.managerId) })).sort((a, b) => a.name.localeCompare(b.name)),
} }
type Plain = ReturnType<typeof plain>
/** Same whatever order the fields of an object come in: the database does not keep that order. */
const sorted = (v: unknown): unknown => Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sorted(x)])) : v
const same = (a: unknown, b: unknown) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))
/** People a test added stay (their documents name them): only the fresh company's own people are compared. */
const ofFresh = (users: Plain['users']) => users.filter(u => fresh.users.some(x => x.name === u.name))

await signIn('layla')
let now = await setup()
if (save === '--save') { writeFileSync(file, JSON.stringify(plain(now), null, 1)); console.log(`saved ${Object.keys(plain(now).company).join(', ')}`); process.exit(0) }
const fresh = JSON.parse(readFileSync(file, 'utf8')) as Plain
const before = now, did: string[] = []
const NOTE = 'QA: back to the setup before the test'

for (const t of now.templates) {
  const url = `/api/process/templates/${t.id}`, name = `${t.flow}${t.scopeKind === 'company' ? '' : ` (${t.branchId ?? t.department})`}`
  if (t.draft?.publishAt) { await call('DELETE', `${url}/schedule`); did.push(`${name}: schedule stopped`) }
  if (t.draft) { await call('DELETE', `${url}/draft`, {}); did.push(`${name}: draft v${t.draft.versionNo} dropped`) }
  if (t.scopeKind !== 'company') { if (t.live) { await call('POST', `${url}/retire`, {}); did.push(`${name}: own setup v${t.live.versionNo} retired`) } continue }
  if (same(t.live?.definition ?? {}, fresh.company[t.flow])) continue
  const first = t.versions.find(v => v.versionNo === 1)!
  await call('POST', `${url}/restore`, { versionId: first.id }); await call('POST', `${url}/publish`, { note: NOTE }); did.push(`${name}: version 1 published again`)
}
for (const l of now.links) { await call('DELETE', `/api/process/links/${l.id}`); did.push('link to an outside system removed') }
for (const g of now.groups) {
  const was = fresh.groups.find(x => x.name === g.name)
  if (g.active && !was) { await call('PUT', '/api/process/groups', { id: g.id, name: g.name, members: g.members, active: false }); did.push(`group ${g.name} switched off`) }
}
for (const d of (await call('GET', '/api/approvals/delegates')).body.rows as { id: string; active: boolean }[]) if (d.active) { await call('POST', `/api/approvals/delegates/${d.id}/end`, {}); did.push('delegate ended') }
if (!same(plain(now).calendar, fresh.calendar)) { await call('PUT', '/api/process/calendar', { ...fresh.calendar, version: now.calendar.version }); did.push('working hours and holidays put back') }
const p = plain(now)
if (!same([p.branches, p.heads, ofFresh(p.users)], [fresh.branches, fresh.heads, fresh.users])) {
  const id = (name: string | null) => now.users.find(u => u.name === name)?.id ?? null
  const gone = p.heads.filter(h => !fresh.heads.some(x => x.department === h.department)).map(h => ({ department: h.department, userId: null }))
  await call('PUT', '/api/process/people', {
    branches: fresh.branches.map(b => ({ id: b.id, managerId: id(b.manager) })), heads: [...fresh.heads.map(h => ({ department: h.department, userId: id(h.head) })), ...gone],
    users: fresh.users.filter(u => id(u.name)).map(u => ({ id: id(u.name), department: u.department, managerId: id(u.manager) })),
  }); did.push('managers and department heads put back')
}

now = await setup()
for (const t of now.templates.filter(x => x.scopeKind === 'company')) console.log(`${t.flow}: v${before.templates.find(x => x.id === t.id)?.live?.versionNo ?? 0} -> v${t.live?.versionNo ?? 0}, standard: ${same(t.live?.definition ?? {}, fresh.company[t.flow]) ? 'yes' : 'NO'}`)
console.log(did.length ? `put back: ${did.join('; ')}` : 'nothing had to be put back')
const own = plain(now); own.users = ofFresh(own.users)
const left = (Object.keys(fresh) as (keyof Plain)[]).filter(k => !same(own[k], fresh[k]))
if (left.length) { for (const k of left) console.error(`still different: ${k}\n  now   ${JSON.stringify(own[k])}\n  fresh ${JSON.stringify(fresh[k])}`); process.exit(1) }
