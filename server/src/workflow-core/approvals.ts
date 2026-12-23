import { workedMs, workedUntil, type Calendar } from './hours.js'

/* Workflow core: approvals. Who may decide now, what one decision does, when an approval is late and when to remind. It works
   on plain values and keeps nothing: the product loads a request, asks here, and saves the answer in its own way. */

/** One approval of a rule: who is asked, how many of them must approve, and what happens while nobody decides. */
export interface Level {
  /** any: one is enough. all: every place named must be filled. min: so many different people */ need: 'any' | 'all' | 'min'; min?: number
  roles: string[]; users: string[]; positions?: string[]; groups?: string[]
  escalateAfterHours?: number; escalateToRole?: string; escalateToUser?: string; remindAfterHours?: number; remindEveryHours?: number
  /** asked at the same time as the level before it */ with?: boolean
}
export interface Rule<L extends Level = Level> { levels: L[]
  /** a different person for each level */ separate?: boolean
  /** false: an owner may not approve what they sent themselves, while there is another approver */ ownerSelf?: boolean }

/** What each of the approvals asked at the same time has reached, by level number. */
export interface SideState { done?: boolean; escalated?: boolean; reassigned?: string | null; since?: string }
/** A request for approval, as the product keeps it. The rule is the one it was sent with, so a later change does not touch it. */
export interface Request { id: string; rule: Rule; status: string; requested_by: string; current_level: number; level_started_at: Date; escalated: boolean; reassigned_to: string | null; sides?: Record<string, SideState> }
/** One of the approvals a request waits for now, as a request that waits for it alone. */
export type Side<R extends Request> = R & { done?: boolean }
/** One decision that was made. */
export interface Step { request_id: string; level_no: number; approver_id: string; acting_for: string | null; decision: string }
/** Someone who is away, and who decides for them. */
export interface Delegation { user_id: string; delegate_id: string }

/** What the core asks the product about its people. */
export interface People<R> {
  users: Map<string, { roleId: string; active: boolean }>
  /** the role that stands in where nobody else can decide */ ownerRole: string
  /** may this person see the document at all (their branch, company, department) */ reaches: (userId: string, r: R) => boolean
  /** the person in a position for this request, such as the manager of who sent it */ position: (position: string, r: R) => string | null
  members: (group: string) => readonly string[]
  /** besides who sent it: whose own request it is, such as the employee of a leave request */ about?: (r: R) => string | null
}
export interface Place { /** the places they fill: role:finance, user:7, position:manager, group:g1, or reassigned, escalation, owner, extra */ slots: string[]; /** who is away, when they decide for someone */ actingFor: string | null }

/** The steps of a rule: level numbers (from 1), those asked at the same time together. */
export const stagesOf = (levels: Pick<Level, 'with'>[]): number[][] => levels.reduce<number[][]>((out, l, i) => { if (l.with && out.length) out.at(-1)!.push(i + 1); else out.push([i + 1]); return out }, [])
/** The step a level belongs to: its place among the steps (from 1), the level numbers in it, and how many steps there are. */
export const stageOf = (rule: Rule, level: number) => { const all = stagesOf(rule.levels), at = Math.max(0, all.findIndex(s => s.includes(level))); return { no: at + 1, of: all.length, levels: all[at] ?? [level] } }

/**
 * The approvals a request waits for now. One at a time is the request itself; where some are asked at the same time, each has
 * its own approvers, late time and reassignment, so everything below works on one of them as if it were the only one.
 */
export function sidesOf<R extends Request>(req: R): Side<R>[] {
  const at = stageOf(req.rule, req.current_level)
  if (at.levels.length < 2) return [req]
  return at.levels.map(no => { const s = req.sides?.[no] ?? {}; return { ...req, current_level: no, done: !!s.done, escalated: !!s.escalated, reassigned_to: s.reassigned ?? null, level_started_at: s.since ? new Date(s.since) : req.level_started_at } })
}
export const openSides = <R extends Request>(req: R) => sidesOf(req).filter(s => !s.done)

const levelOf = (r: Request): Level | undefined => r.rule.levels[r.current_level - 1]
/** Every place a level names: role:finance, user:arjun, position:branch_manager, group:g1. */
const placesOf = (l: Level) => [...l.roles.map(x => `role:${x}`), ...l.users.map(x => `user:${x}`), ...(l.positions ?? []).map(x => `position:${x}`), ...(l.groups ?? []).map(x => `group:${x}`)]
/** The places of a level this user fills. */
function placesFor<R extends Request>(l: Level, req: R, p: People<R>, id: string): string[] {
  const role = p.users.get(id)?.roleId
  return placesOf(l).filter(x => { const [k, v] = [x.slice(0, x.indexOf(':')), x.slice(x.indexOf(':') + 1)]
    return k === 'role' ? role === v : k === 'user' ? id === v : k === 'group' ? p.members(v).includes(id) : p.position(v, req) === id })
}
/** People who approved another level of this request, before this one or beside it (the one who pressed, and the one they acted for). */
export const earlier = (req: Request, steps: Step[]) => new Set(steps.filter(s => s.request_id === req.id && s.level_no !== req.current_level && s.decision === 'approved').flatMap(s => s.acting_for ? [s.approver_id, s.acting_for] : [s.approver_id]))
/** One decision is enough for the whole level: an escalation, a reassignment, or an owner standing in for a level nobody can decide. */
const forAll = (slots: string[]) => slots.some(x => x === 'escalation' || x === 'owner' || x === 'reassigned')

/**
 * Who may decide the current level of a request: users in the level's roles, groups or positions or named on it, who can
 * reach the document, never the person who raised it (unless an owner, where the rule lets them); the person it was
 * reassigned to, alone; the escalation role or user once the level has escalated; and the delegate of any of them who is
 * away. A place nobody can fill goes to the owners, and so does a level nobody can decide.
 */
export function approvers<R extends Request>(req: R, p: People<R>, dels: Delegation[], steps: Step[] = []): Map<string, Place> {
  const level = levelOf(req), out = new Map<string, Place>()
  if (!level) return out
  const before = req.rule.separate ? earlier(req, steps) : new Set<string>(), about = p.about?.(req) ?? null
  const isOwner = (id: string) => p.users.get(id)?.roleId === p.ownerRole
  // whose own document it is: the person who sent it, and the one it is about
  const own = (id: string) => id === req.requested_by || (!!about && id === about)
  const okUser = (id: string) => !!p.users.get(id)?.active && p.reaches(id, req) && !before.has(id) && (!own(id) || (isOwner(id) && req.rule.ownerSelf !== false))
  // owners who can stand in: not the sender or an earlier approver where the rule keeps them apart, unless there is no other
  const all = [...p.users].filter(([id, u]) => u.active && isOwner(id)).map(([id]) => id)
  const apart = all.filter(id => !before.has(id) && (!own(id) || req.rule.ownerSelf !== false))
  const owners = apart.length ? apart : all
  const direct = new Map<string, string[]>()
  const give = (id: string, slot: string) => { const had = direct.get(id) ?? []; if (!had.includes(slot)) direct.set(id, [...had, slot]) }
  const moved = req.reassigned_to && okUser(req.reassigned_to) ? req.reassigned_to : null
  if (moved) give(moved, 'reassigned')
  else {
    for (const id of p.users.keys()) if (okUser(id)) for (const x of placesFor(level, req, p, id)) give(id, x)
    if (direct.size && level.need === 'all') for (const x of placesOf(level)) if (![...direct.values()].some(v => v.includes(x))) for (const o of owners) give(o, x)
    if (direct.size && level.need === 'min' && direct.size < (level.min ?? 1)) for (const o of owners) give(o, 'extra')
  }
  if (req.escalated) {
    for (const [id, u] of p.users) if (level.escalateToRole && u.roleId === level.escalateToRole && okUser(id)) give(id, 'escalation')
    if (level.escalateToUser && okUser(level.escalateToUser)) give(level.escalateToUser, 'escalation')
  }
  if (!direct.size) for (const id of owners) direct.set(id, ['owner'])
  for (const [id, slots] of direct) out.set(id, { slots, actingFor: null })
  for (const d of dels) {
    const forSlots = direct.get(d.user_id), del = p.users.get(d.delegate_id)
    if (!forSlots || !del?.active || own(d.delegate_id) || before.has(d.delegate_id)) continue
    if (!out.has(d.delegate_id)) out.set(d.delegate_id, { slots: forSlots, actingFor: d.user_id })
  }
  return out
}

/** The places of an "all" level filled by the approvals so far. */
function filledPlaces<R extends Request>(req: R, p: People<R>, dels: Delegation[], steps: Step[]): Set<string> {
  const level = levelOf(req)!, now = approvers(req, p, dels, steps), out = new Set<string>()
  for (const s of steps) if (s.request_id === req.id && s.level_no === req.current_level && s.decision === 'approved') {
    const id = s.acting_for ?? s.approver_id
    for (const x of [...placesFor(level, req, p, id), ...(now.get(id)?.slots ?? [])]) out.add(x)
  }
  return out
}
/** On a level where everyone named must approve: is one of this user's places still open? (One Finance user approving fills the Finance place.) */
export function stillOpen<R extends Request>(req: R, p: People<R>, dels: Delegation[], slots: string[], steps: Step[]): boolean {
  const level = levelOf(req)
  if (!level || level.need !== 'all' || forAll(slots)) return true
  const filled = filledPlaces(req, p, dels, steps)
  return slots.some(x => !filled.has(x))
}

/** Everyone who may decide something this request waits for now. */
export const allApprovers = <R extends Request>(req: R, p: People<R>, dels: Delegation[], steps: Step[] = []) => [...new Set(openSides(req).flatMap(s => [...approvers(s, p, dels, steps).keys()]))]
export interface Mine<R extends Request> { side: Side<R>; slots: string[]; actingFor: string | null }
/**
 * What this user may decide now. Where a different person is needed at each level, one decision counts for one approval only:
 * the one they are named on before one they only stand in for, and then the one with the fewest others.
 */
export function mine<R extends Request>(req: R, p: People<R>, dels: Delegation[], steps: Step[], userId: string): Mine<R>[] {
  if (req.status !== 'pending') return []
  const out = openSides(req).map(side => { const all = approvers(side, p, dels, steps); return { side, all: all.size, me: all.get(userId) } })
    .filter(x => x.me && !steps.some(s => s.request_id === req.id && s.level_no === x.side.current_level && s.approver_id === userId) && stillOpen(x.side, p, dels, x.me.slots, steps))
    .map(x => ({ side: x.side, slots: x.me!.slots, actingFor: x.me!.actingFor, all: x.all }))
  const stand = (x: { slots: string[]; actingFor: string | null }) => (x.slots.includes('owner') ? 2 : 0) + (x.actingFor ? 1 : 0)
  return req.rule.separate ? out.sort((a, b) => stand(a) - stand(b) || a.all - b.all || a.side.current_level - b.side.current_level).slice(0, 1) : out
}

/**
 * What an approval by this user does to a request. `given`: what they approve with it (from `mine`); `steps`: the decisions
 * before it. approved: nothing is left to ask. A new `level`: the request goes on to it, with a new start and without its
 * sides. Otherwise it still waits, and `done` names the levels that are complete now.
 */
export function afterApproval<R extends Request>(req: R, p: People<R>, dels: Delegation[], steps: Step[], given: Mine<R>[], userId: string): { approved: boolean; level: number | null; done: number[] } {
  const done = given.filter(({ side, slots, actingFor }) => {
    // "all": every place named on the level is filled; "min": enough different people (an escalation, a reassignment or an owner standing in decides for the level)
    const level = levelOf(side)!, prior = steps.filter(s => s.request_id === req.id && s.level_no === side.current_level && s.decision === 'approved')
    const filled = filledPlaces(side, p, dels, steps)
    slots.forEach(x => filled.add(x))
    const people = new Set([...prior.map(x => x.acting_for ?? x.approver_id), actingFor ?? userId])
    const could = [...approvers(side, p, dels, steps).values()].filter(x => !x.actingFor).length
    return forAll(slots) || level.need === 'any' || (level.need === 'min' ? people.size >= Math.max(1, Math.min(level.min ?? 1, could)) : placesOf(level).every(x => filled.has(x)))
  }).map(g => g.side.current_level)
  // approvals asked at the same time come together here: the request goes on when the last of them is given
  if (done.length < openSides(req).length) return { approved: false, level: null, done }
  const to = stageOf(req.rule, req.current_level).levels.at(-1)! + 1
  return to > req.rule.levels.length ? { approved: true, level: null, done } : { approved: false, level: to, done }
}

/** The moment an approval is late, in working hours. Null: no late time, or late already. */
export function lateAt(side: Side<Request>, cal: Calendar | null): Date | null {
  const h = levelOf(side)?.escalateAfterHours
  return h && !side.done && !side.escalated ? workedUntil(cal, side.level_started_at, h * 3600_000) : null
}
/** Has it waited so long that the escalation people may decide too? */
export function isLate(side: Side<Request>, cal: Calendar | null, now = new Date()): boolean {
  const h = levelOf(side)?.escalateAfterHours
  return !!h && !side.escalated && workedMs(cal, side.level_started_at, now) >= h * 3600_000
}
/** How many reminders should have gone out by now, never more than `most`, so a forgotten document does not fill everyone's bell. */
export function remindersDue(side: Side<Request>, cal: Calendar | null, now = new Date(), most = 10): number {
  const l = levelOf(side)
  if (!l?.remindAfterHours) return 0
  const hours = workedMs(cal, side.level_started_at, now) / 3600_000
  return hours < l.remindAfterHours ? 0 : Math.min(most, 1 + (l.remindEveryHours ? Math.floor((hours - l.remindAfterHours) / l.remindEveryHours + 1e-9) : 0))
}
