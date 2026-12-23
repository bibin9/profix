import { isMaster, wholeCompany, type ApprovalRule, type Cond, type Level, type Setup, type Test, type When } from './process'

/* Workflow Studio 2B: the approval rules of one document as a chart, and the changes made on it. The chart is drawn from
   the rules and every change on it changes the rules, so the Simple view and the Canvas view are always the same thing
   and nothing can be drawn that the approvals would not do. No screen code here. */

export const COL = 290, ROW = 168, CARD_W = 236, CARD_H = 96, SIDE = 134, JOIN_W = 44
export const MOST_LEVELS = 5, MOST_RULES = 30

export type StepKind = 'start' | 'rule' | 'level' | 'join' | 'go' | 'free' | 'credit'
export interface ChartNode { id: string; kind: StepKind; x: number; y: number; rule?: ApprovalRule; ruleAt?: number; level?: Level; levelAt?: number; off?: boolean; /** where an approval asked at the same time as this one goes */ beside?: Slot }
/** Where a + on a line puts a new step. */
export type Slot = { kind: 'rule'; at: number } | { kind: 'level'; rule: string; at: number; beside?: true }
export interface ChartEdge { id: string; from: string; to: string; way: 'down' | 'across'; label: '' | 'yes' | 'no' | 'off'; off?: boolean; slot?: Slot }
export interface Chart { nodes: ChartNode[]; edges: ChartEdge[] }

export const ruleKey = (id: string) => `rule:${id}`
export const levelKey = (rule: string, at: number) => `level:${rule}:${at}`

/** The places of a rule's approvals (from 0), those asked at the same time together. */
export const stagesOf = (levels: Pick<Level, 'with'>[]): number[][] => levels.reduce<number[][]>((out, l, i) => { if (l.with && out.length) out.at(-1)!.push(i); else out.push([i]); return out }, [])
/** What an approval is called: 2, or 2a and 2b where two are asked at the same time. */
export function levelNo(levels: Pick<Level, 'with'>[], at: number): string {
  const all = stagesOf(levels), k = all.findIndex(s => s.includes(at)), s = all[k] ?? [at]
  return `${k + 1}${s.length > 1 ? 'abcde'[s.indexOf(at)] : ''}`
}

/** The chart of a document: from the top, each rule asks its question; yes goes across through its levels, no goes down to the next. */
export function chartOf(rules: ApprovalRule[], creditAsks = false): Chart {
  const nodes: ChartNode[] = [{ id: 'start', kind: 'start', x: 0, y: 0 }], edges: ChartEdge[] = []
  let y = ROW, above = 'start', label: ChartEdge['label'] = '', above_off = false
  rules.forEach((r, i) => {
    const id = ruleKey(r.id), off = !r.active
    nodes.push({ id, kind: 'rule', x: 0, y, rule: r, ruleAt: i, off })
    edges.push({ id: `${above}>${id}`, from: above, to: id, way: 'down', label, off: above_off, slot: { kind: 'rule', at: i } })
    let left = id, x = COL, deep = 1
    stagesOf(r.levels).forEach((stage, k) => {
      stage.forEach((at, j) => {
        const lid = levelKey(r.id, at)
        nodes.push({ id: lid, kind: 'level', x, y: y + j * SIDE, rule: r, ruleAt: i, level: r.levels[at]!, levelAt: at, off, ...(j === stage.length - 1 && r.levels.length < MOST_LEVELS ? { beside: { kind: 'level' as const, rule: r.id, at: at + 1, beside: true as const } } : {}) })
        edges.push({ id: `${left}>${lid}`, from: left, to: lid, way: 'across', label: k || j ? '' : 'yes', off, ...(j ? {} : { slot: { kind: 'level' as const, rule: r.id, at } }) })
      })
      left = levelKey(r.id, stage[0]!); x += COL; deep = Math.max(deep, stage.length)
      if (stage.length > 1) {
        // they come together again: the document goes on when each of them has approved
        const join = `join:${r.id}:${stage[0]}`
        nodes.push({ id: join, kind: 'join', x, y, rule: r, ruleAt: i, off })
        for (const at of stage) edges.push({ id: `${levelKey(r.id, at)}>${join}`, from: levelKey(r.id, at), to: join, way: 'across', label: '', off })
        left = join; x += JOIN_W + COL - CARD_W
      }
    })
    const go = `go:${r.id}`
    nodes.push({ id: go, kind: 'go', x, y, rule: r, ruleAt: i, off })
    edges.push({ id: `${left}>${go}`, from: left, to: go, way: 'across', label: r.levels.length ? '' : 'yes', off, slot: { kind: 'level', rule: r.id, at: r.levels.length } })
    above = id; label = off ? 'off' : 'no'; above_off = off; y += ROW + (deep - 1) * SIDE
  })
  if (creditAsks) {
    nodes.push({ id: 'credit', kind: 'credit', x: 0, y }, { id: 'go:credit', kind: 'go', x: COL, y })
    edges.push({ id: `${above}>credit`, from: above, to: 'credit', way: 'down', label, off: above_off, slot: { kind: 'rule', at: rules.length } }, { id: 'credit>go', from: 'credit', to: 'go:credit', way: 'across', label: 'yes' })
    above = 'credit'; label = 'no'; above_off = false; y += ROW
  }
  nodes.push({ id: 'free', kind: 'free', x: 0, y })
  edges.push({ id: `${above}>free`, from: above, to: 'free', way: 'down', label, off: above_off, ...(creditAsks ? {} : { slot: { kind: 'rule' as const, at: rules.length } }) })
  return { nodes, edges }
}

/** The steps and lines a tested document takes: down to the rule that fits and across it, or down to the end. */
export function pathOf(c: Chart, hit: string | null): Set<string> {
  const out = new Set<string>(['start']), next = ['start']
  while (next.length) {
    const at = next.shift()!, node = c.nodes.find(n => n.id === at)!
    const across = node.kind === 'level' || node.kind === 'join' || (node.kind === 'rule' && node.rule!.id === hit) || (node.kind === 'credit' && hit === 'credit')
    // approvals asked at the same time are all on the way
    for (const e of c.edges.filter(x => x.from === at && x.way === (across ? 'across' : 'down'))) { out.add(e.id); if (!out.has(e.to)) { out.add(e.to); next.push(e.to) } }
  }
  return out
}

/* ---- changes ---- */
/** The rules of one document put back among all the rules of the flow; the other documents' rules keep their places. */
export function withGate(all: ApprovalRule[], gate: string, rules: ApprovalRule[]): ApprovalRule[] {
  const left = [...rules], out: ApprovalRule[] = []
  let last = -1
  for (const r of all) {
    if (r.gate !== gate) { out.push(r); continue }
    const n = left.shift(); if (n) { out.push(n); last = out.length }
  }
  if (left.length) { if (last < 0) out.push(...left); else out.splice(last, 0, ...left) }
  return out
}
const put = <T,>(list: T[], at: number, x: T) => [...list.slice(0, at), x, ...list.slice(at)]
export const addRule = (rules: ApprovalRule[], at: number, r: ApprovalRule) => put(rules, at, r)
export const changeRule = (rules: ApprovalRule[], r: ApprovalRule) => rules.map(x => x.id === r.id ? r : x)
export const removeRule = (rules: ApprovalRule[], id: string) => rules.filter(x => x.id !== id)
/** To the place `at` in the list as it stands (0 is the top). */
export function moveRule(rules: ApprovalRule[], id: string, at: number): ApprovalRule[] {
  const from = rules.findIndex(r => r.id === id); if (from < 0) return rules
  const rest = rules.filter(r => r.id !== id)
  return put(rest, Math.max(0, Math.min(rest.length, at)), rules[from]!)
}
export const newLevel = (): Level => ({ name: '', need: 'any', roles: [], users: [] })
const alone = (l: Level): Level => { const n = { ...l }; delete n.with; return n }
/** Where a new approval lands: beside the ones asked at the same time, otherwise never in the middle of them but after. */
export function placeFor(levels: Level[], at: number, beside = false): number {
  let to = Math.max(0, Math.min(levels.length, at))
  if (!beside) while (levels[to]?.with) to++
  return to
}
export const addLevel = (rules: ApprovalRule[], rule: string, at: number, l: Level, beside = false) => rules.map(r => {
  if (r.id !== rule || r.levels.length >= MOST_LEVELS) return r
  const to = placeFor(r.levels, at, beside)
  return { ...r, levels: put(r.levels, to, beside && to > 0 ? { ...l, with: true as const } : alone(l)) }
})
export const changeLevel = (rules: ApprovalRule[], rule: string, at: number, patch: Partial<Level>) => rules.map(r => r.id === rule ? { ...r, levels: r.levels.map((l, i) => { if (i !== at) return l; const n = { ...l, ...patch }; return n.with && at ? n : alone(n) }) } : r)
/** Taken out of a list; when it was the first of those asked at the same time, the next of them is the first now. */
const without = (levels: Level[], at: number) => levels.filter((_, i) => i !== at).map((l, i) => i === at && l.with && !levels[at]!.with ? alone(l) : l)
/** The last level of a rule stays: a rule without an approver would hold nothing. */
export const removeLevel = (rules: ApprovalRule[], rule: string, at: number) => rules.map(r => r.id === rule && r.levels.length > 1 ? { ...r, levels: without(r.levels, at) } : r)
/** A level to another place in its rule, or into another rule; null when it cannot go there. `to.at` counts without the level itself. */
export function moveLevel(rules: ApprovalRule[], from: { rule: string; at: number }, to: { rule: string; at: number; beside?: boolean }): ApprovalRule[] | null {
  const a = rules.find(r => r.id === from.rule), b = rules.find(r => r.id === to.rule), l = a?.levels[from.at]
  if (!a || !b || !l) return null
  if (a !== b && (a.levels.length < 2 || b.levels.length >= MOST_LEVELS)) return null
  const less = changeRule(rules, { ...a, levels: without(a.levels, from.at) })
  return addLevel(less, b.id, to.at, l, to.beside)
}
/** One step earlier or later: an approval on its own passes the step next to it; one of several asked at the same time leaves them. Null when there is no such step. */
export function shiftLevel(rules: ApprovalRule[], rule: string, at: number, by: -1 | 1): { rules: ApprovalRule[]; at: number } | null {
  const r = rules.find(x => x.id === rule), all = stagesOf(r?.levels ?? []), k = all.findIndex(s => s.includes(at)), s = all[k]
  if (!r || !s) return null
  if (s.length > 1) { const to = by < 0 ? s[0]! : s.at(-1)!; return { rules: moveLevel(rules, { rule, at }, { rule, at: to })!, at: to } }
  const other = all[k + by]
  if (!other) return null
  const to = by < 0 ? other[0]! : other.at(-1)!
  return { rules: moveLevel(rules, { rule, at }, { rule, at: to })!, at: to }
}
/** A name no other rule has: "Orders above 50,000 (2)". */
export function freeName(name: string, taken: string[]): string {
  const has = new Set(taken.map(x => x.trim().toLowerCase()))
  if (!has.has(name.trim().toLowerCase())) return name
  const stem = name.replace(/ \(\d+\)$/, '').slice(0, 74)
  for (let i = 2; ; i++) { const n = `${stem} (${i})`; if (!has.has(n.toLowerCase())) return n }
}
export const copyRule = (r: ApprovalRule, id: string, taken: string[]): ApprovalRule => ({ ...structuredClone(r), id, name: freeName(r.name, taken) })

/* ---- checks ---- */
const tests = (w: When | undefined): Test[] => (w?.items ?? []).flatMap(x => 'join' in x ? tests(x) : [x])
const ITEMS: (keyof Cond)[] = ['discountPctAbove', 'marginPctBelow', 'overCreditLimit']
/** May a rule made for one document be used on another? Only when everything it asks is known there. */
export function fitsDoc(r: Pick<ApprovalRule, 'conditions' | 'when'> & Partial<Pick<ApprovalRule, 'levels'>>, docType: string, fields: Setup['catalog']['fields']): boolean {
  if (tests(r.when).some(t => !fields.find(f => f.id === t.field)?.docs.includes(docType))) return false
  const sales = ['quotation', 'sales_order', 'invoice'].includes(docType)
  if ((docType === 'leave' || isMaster(docType)) && (r.conditions.amountFrom !== undefined || r.conditions.amountTo !== undefined)) return false
  if (wholeCompany(docType) && (r.conditions.branchIds?.length || r.levels?.some(l => l.positions?.includes('branch_manager')))) return false
  if (!sales && ITEMS.some(k => r.conditions[k] !== undefined)) return false
  if (r.conditions.warrantyCase && !docType.endsWith('_return')) return false
  return !r.conditions.itemCategories?.length || !!fields.find(f => f.id === 'category')?.docs.includes(docType)
}
const isAlways = (r: ApprovalRule) => !r.when && !Object.keys(r.conditions).length
const onlyAmount = (r: ApprovalRule) => !r.when && Object.keys(r.conditions).every(k => k === 'amountFrom' || k === 'amountTo')
/** The rule above that already takes every document this one asks for, so this one is never reached. */
export function hiddenBy(rules: ApprovalRule[], at: number): ApprovalRule | undefined {
  const r = rules[at]!
  if (!r.active) return undefined
  return rules.slice(0, at).find(a => a.active && (isAlways(a) || (onlyAmount(a)
    && (a.conditions.amountFrom ?? -Infinity) <= (r.conditions.amountFrom ?? -Infinity) && (a.conditions.amountTo ?? Infinity) >= (r.conditions.amountTo ?? Infinity))))
}
/** Approvers of a level that nobody stands behind any more: a group with no one in it, or people who left. */
export function nobodyIn(l: Level, s: Pick<Setup, 'groups' | 'users'>): boolean {
  if (l.positions?.length || l.roles.length) return false
  if (!l.groups?.length && !l.users.length) return false
  const here = (id: string) => s.users.some(u => u.id === id)
  return !l.users.some(here) && !(l.groups ?? []).some(g => s.groups.find(x => x.id === g && x.active)?.members.some(here))
}
/** Branches where an approval that asks only the branch manager has none set, so it goes to the Owner there. */
export function noManager(l: Level, r: Pick<ApprovalRule, 'conditions'>, s: Pick<Setup, 'branches'>, branchId?: string | null): string[] {
  if (!l.positions?.includes('branch_manager') || l.positions.length > 1 || l.roles.length || l.users.length || l.groups?.length) return []
  const only = r.conditions.branchIds
  return s.branches.filter(b => !b.managerId && (!branchId || b.id === branchId) && (!only?.length || only.includes(b.id))).map(b => b.name)
}

/* ---- undo and redo ---- */
export interface Past<T> { back: T[]; now: T; ahead: T[]; key: string; at: number }
export const startPast = <T,>(now: T): Past<T> => ({ back: [], now, ahead: [], key: '', at: 0 })
/** Typing in one box is one step: changes with the same key close together replace each other. */
export const did = <T,>(p: Past<T>, now: T, key = '', at = Date.now()): Past<T> =>
  key && key === p.key && at - p.at < 1500 ? { ...p, now, ahead: [], at } : { back: [...p.back.slice(-99), p.now], now, ahead: [], key, at }
export const undo = <T,>(p: Past<T>): Past<T> => p.back.length ? { back: p.back.slice(0, -1), now: p.back.at(-1)!, ahead: [p.now, ...p.ahead], key: '', at: 0 } : p
export const redo = <T,>(p: Past<T>): Past<T> => p.ahead.length ? { back: [...p.back, p.now], now: p.ahead[0]!, ahead: p.ahead.slice(1), key: '', at: 0 } : p
