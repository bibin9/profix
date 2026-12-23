import type { ApprovalRule, Cond, Level, Setup, Test, When } from './process'

/* Workflow Studio 2B: the approval rules of one document as a chart, and the changes made on it. The chart is drawn from
   the rules and every change on it changes the rules, so the Simple view and the Canvas view are always the same thing
   and nothing can be drawn that the approvals would not do. No screen code here. */

export const COL = 290, ROW = 168, CARD_W = 236, CARD_H = 96
export const MOST_LEVELS = 5, MOST_RULES = 30

export type StepKind = 'start' | 'rule' | 'level' | 'go' | 'free' | 'credit'
export interface ChartNode { id: string; kind: StepKind; x: number; y: number; rule?: ApprovalRule; ruleAt?: number; level?: Level; levelAt?: number; off?: boolean }
/** Where a + on a line puts a new step. */
export type Slot = { kind: 'rule'; at: number } | { kind: 'level'; rule: string; at: number }
export interface ChartEdge { id: string; from: string; to: string; way: 'down' | 'across'; label: '' | 'yes' | 'no' | 'off'; off?: boolean; slot?: Slot }
export interface Chart { nodes: ChartNode[]; edges: ChartEdge[] }

export const ruleKey = (id: string) => `rule:${id}`
export const levelKey = (rule: string, at: number) => `level:${rule}:${at}`

/** The chart of a document: from the top, each rule asks its question; yes goes across through its levels, no goes down to the next. */
export function chartOf(rules: ApprovalRule[], creditAsks = false): Chart {
  const nodes: ChartNode[] = [{ id: 'start', kind: 'start', x: 0, y: 0 }], edges: ChartEdge[] = []
  let above = 'start', label: ChartEdge['label'] = '', above_off = false
  rules.forEach((r, i) => {
    const id = ruleKey(r.id), y = (i + 1) * ROW, off = !r.active
    nodes.push({ id, kind: 'rule', x: 0, y, rule: r, ruleAt: i, off })
    edges.push({ id: `${above}>${id}`, from: above, to: id, way: 'down', label, off: above_off, slot: { kind: 'rule', at: i } })
    let left = id
    r.levels.forEach((l, k) => {
      const lid = levelKey(r.id, k)
      nodes.push({ id: lid, kind: 'level', x: (k + 1) * COL, y, rule: r, ruleAt: i, level: l, levelAt: k, off })
      edges.push({ id: `${left}>${lid}`, from: left, to: lid, way: 'across', label: k ? '' : 'yes', off, slot: { kind: 'level', rule: r.id, at: k } })
      left = lid
    })
    const go = `go:${r.id}`
    nodes.push({ id: go, kind: 'go', x: (r.levels.length + 1) * COL, y, rule: r, ruleAt: i, off })
    edges.push({ id: `${left}>${go}`, from: left, to: go, way: 'across', label: r.levels.length ? '' : 'yes', off, slot: { kind: 'level', rule: r.id, at: r.levels.length } })
    above = id; label = off ? 'off' : 'no'; above_off = off
  })
  let y = (rules.length + 1) * ROW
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
  const out = new Set<string>(['start'])
  let at = 'start'
  for (let k = 0; k < c.nodes.length + 1; k++) {
    const node = c.nodes.find(n => n.id === at)!
    const across = node.kind === 'level' || (node.kind === 'rule' && node.rule!.id === hit) || (node.kind === 'credit' && hit === 'credit')
    const e = c.edges.find(x => x.from === at && x.way === (across ? 'across' : 'down'))
    if (!e) break
    out.add(e.id); out.add(e.to); at = e.to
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
export const addLevel = (rules: ApprovalRule[], rule: string, at: number, l: Level) => rules.map(r => r.id === rule && r.levels.length < MOST_LEVELS ? { ...r, levels: put(r.levels, at, l) } : r)
export const changeLevel = (rules: ApprovalRule[], rule: string, at: number, patch: Partial<Level>) => rules.map(r => r.id === rule ? { ...r, levels: r.levels.map((l, i) => i === at ? { ...l, ...patch } : l) } : r)
/** The last level of a rule stays: a rule without an approver would hold nothing. */
export const removeLevel = (rules: ApprovalRule[], rule: string, at: number) => rules.map(r => r.id === rule && r.levels.length > 1 ? { ...r, levels: r.levels.filter((_, i) => i !== at) } : r)
/** A level to another place in its rule, or into another rule; null when it cannot go there. */
export function moveLevel(rules: ApprovalRule[], from: { rule: string; at: number }, to: { rule: string; at: number }): ApprovalRule[] | null {
  const a = rules.find(r => r.id === from.rule), b = rules.find(r => r.id === to.rule), l = a?.levels[from.at]
  if (!a || !b || !l) return null
  if (a === b) {
    const rest = a.levels.filter((_, i) => i !== from.at)
    return changeRule(rules, { ...a, levels: put(rest, Math.max(0, Math.min(rest.length, to.at)), l) })
  }
  if (a.levels.length < 2 || b.levels.length >= MOST_LEVELS) return null
  return addLevel(removeLevel(rules, a.id, from.at), b.id, Math.min(b.levels.length, to.at), l)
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
export function fitsDoc(r: Pick<ApprovalRule, 'conditions' | 'when'>, docType: string, fields: Setup['catalog']['fields']): boolean {
  if (tests(r.when).some(t => !fields.find(f => f.id === t.field)?.docs.includes(docType))) return false
  const sales = ['quotation', 'sales_order', 'invoice'].includes(docType)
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
