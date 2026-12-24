import { onWord } from '../../lib/setupWords'
import { cx } from '../../lib/util'
import { SlideSide, useSlide } from '../../components/Slide'
import '@xyflow/react/dist/base.css'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import { Background, Controls, EdgeLabelRenderer, BaseEdge, getSmoothStepPath, Handle, MiniMap, Position, ReactFlow, ReactFlowProvider, getStraightPath, useReactFlow, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, CheckCheck, CircleCheck, Copy, FlaskConical, HelpCircle, LayoutTemplate, Maximize2, Minimize2, Play, Plus, Redo2, Split, Trash2, TriangleAlert, Undo2, UserCheck, X } from 'lucide-react'
import { Badge, Btn, Field } from '../../components/ui'
import { t as tx, tf } from '../../lib/i18n'
import type { ApprovalRule, Level, Setup, StepInfo } from '../../lib/process'
import { CARD_H, CARD_W, JOIN_W, MOST_LEVELS, MOST_RULES, addLevel, addRule, changeLevel, changeRule, chartOf, copyRule, fitsDoc, freeName, hiddenBy, levelKey, levelNo, moveLevel, moveRule, newLevel, noManager, nobodyIn, pathOf, placeFor, removeLevel, removeRule, ruleKey, shiftLevel, stagesOf, type ChartEdge, type ChartNode, type Slot } from '../../lib/flowChart'
import { GroupPop } from './Approvers'
import { LevelFields, RuleFlags, RuleWhen, levelPeople, newId, ruleFaults, ruleWords, type Names } from './Rules'

/* Workflow Studio 2B: the Canvas view. The rules of one document as a chart: questions from the top, approvals across.
   Everything here changes the same rules as the Simple view. Steps are added with the + on a line, by dragging one onto
   it, or from the keyboard; the chart always lays itself out. */

type What = 'rule' | 'level'
/** What was tested with Test a document: the rule that fits, and who approves at each of its levels. */
export interface Tested { hit: string | null; people: string[][]; /** the document follows another setup than the one on the chart */ elsewhere?: string }
interface Shared { edit: boolean; names: Names; sel: string; path: Set<string> | null; tested: Tested | null; drag: What | null; add: (s: Slot, from?: DataTransfer | null) => void; docName: string }
const Ctx = createContext<Shared | null>(null)
const useShared = () => useContext(Ctx)!

const DRAG = 'application/x-profix-step'
const clip: { now: { kind: 'rule'; rule: ApprovalRule } | { kind: 'level'; level: Level } | null } = { now: null }

const ways = (down: boolean) => <>
  <Handle type="target" position={down ? Position.Top : Position.Left} id={down ? 'top' : 'left'} isConnectable={false} />
  {down && <Handle type="source" position={Position.Bottom} id="down" isConnectable={false} />}
  <Handle type="source" position={Position.Right} id="across" isConnectable={false} />
</>

/** What a step draws comes with the step itself: the chart may draw a step once more after its rule is gone. */
type Step = Node<{ n: ChartNode; bad: string[]; warn: string[] }>
function Card({ data }: NodeProps<Step>) {
  const { n, bad, warn } = data, s = useShared()
  const on = s.path?.has(n.id), dim = s.path && !on
  const cls = `cv-card cv-${n.kind}${s.sel === n.id ? ' on' : ''}${n.off ? ' off' : ''}${bad.length ? ' bad' : ''}${on ? ' path' : ''}${dim ? ' dim' : ''}`
  const mark = bad.length || warn.length ? <span className={`cv-mark ${bad.length ? 'bad' : 'warn'}`} title={[...bad, ...warn].join(' ')}><TriangleAlert size={14} aria-hidden /><span className="sr-only">{[...bad, ...warn].join(' ')}</span></span> : null
  switch (n.kind) {
    case 'start': return <div className="cv-end"><span className={`cv-pill${on ? ' path' : ''}`}><Play size={13} aria-hidden /> {tf('{doc} is submitted', { doc: tx(s.docName) })}</span><Handle type="source" position={Position.Bottom} id="down" isConnectable={false} /></div>
    case 'free': return <div className="cv-end"><Handle type="target" position={Position.Top} id="top" isConnectable={false} /><span className={`cv-pill cv-ok${on ? ' path' : ''}${dim ? ' dim' : ''}`} data-testid="cv-free"><CircleCheck size={13} aria-hidden /> {tx('No approval needed')}</span></div>
    case 'go': return <div className="cv-end cv-end-go"><Handle type="target" position={Position.Left} id="left" isConnectable={false} /><span className={`cv-pill cv-ok${n.off ? ' off' : ''}${on ? ' path' : ''}${dim ? ' dim' : ''}`}><Check size={13} aria-hidden /> {tx('Approved')}</span></div>
    case 'join': return <div className="cv-end"><Handle type="target" position={Position.Left} id="left" isConnectable={false} /><span className={`cv-pill cv-join${n.off ? ' off' : ''}${on ? ' path' : ''}${dim ? ' dim' : ''}`} title={tx('Goes on when all of them have approved')} data-testid={`cv-join-${n.rule!.name}`}><CheckCheck size={15} aria-hidden /><span className="sr-only">{tx('Goes on when all of them have approved')}</span></span><Handle type="source" position={Position.Right} id="across" isConnectable={false} /></div>
    case 'credit': return <div className={cls} data-testid="cv-credit"><div className="cv-kind"><HelpCircle size={14} aria-hidden /> {tx('Built in')}</div><b>{tx('Customer over credit limit?')}</b><span className="small muted">{tx('Then Finance approves')}</span>{ways(true)}</div>
    case 'rule': return <div className={cls} data-testid={`cv-rule-${n.rule!.name}`} data-off={n.off || undefined}>
      <div className="cv-kind"><HelpCircle size={14} aria-hidden /> {tf('Rule {n}', { n: n.ruleAt! + 1 })}{n.off && <Badge tone="neutral">{tx('Off')}</Badge>}{mark}</div>
      <b dir="auto">{n.rule!.name || tx('No name yet')}</b><span className="small muted cv-two" dir="auto">{ruleWords(n.rule!, s.names)}</span>{ways(true)}</div>
    default: {
      const l = n.level!, takes = s.drag === 'level', slot = n.beside, who = levelPeople(l, s.names), named = on ? s.tested?.people[n.levelAt!] : undefined
      return <div className={cls} data-testid={`cv-level-${n.rule!.name}-${n.levelAt! + 1}`}>
        <div className="cv-kind"><UserCheck size={14} aria-hidden /> {l.name || tf('Approval {n}', { n: levelNo(n.rule!.levels, n.levelAt!) })}{mark}</div>
        <b className="cv-two" dir="auto">{(named ?? who).join(l.need === 'all' ? ` ${tx('and')} ` : l.need === 'min' ? ', ' : ` ${tx('or')} `) || tx('Choose who approves')}</b>
        <span className="small muted">{[l.need === 'all' && who.length > 1 ? tx('All must approve') : l.need === 'min' ? tf('At least {n} people', { n: l.min ?? '?' }) : who.length > 1 ? tx('Any one of them') : '', l.remindAfterHours ? tf('Reminder after {n} h', { n: l.remindAfterHours }) : '', l.escalateAfterHours ? tf('Late after {n} h', { n: l.escalateAfterHours }) : ''].filter(Boolean).join(' · ')}</span>{ways(false)}
        {slot && s.edit && <button type="button" className={`cv-plus cv-beside nodrag nopan${takes ? ' takes' : ''}`} aria-label={tx('Add an approval at the same time')} title={tx('Add an approval at the same time')} onClick={ev => { ev.stopPropagation(); s.add(slot) }} data-testid={`cv-add-beside-${n.rule!.id}-${n.levelAt}`}
          onDragOver={ev => { if (takes) { ev.preventDefault(); ev.dataTransfer.dropEffect = 'copy' } }} onDrop={ev => { ev.preventDefault(); s.add(slot, ev.dataTransfer) }}><Plus size={13} aria-hidden /></button>}</div>
    }
  }
}

function Line({ id, sourceX, sourceY, targetX, targetY, data }: EdgeProps<Edge<{ e: ChartEdge }>>) {
  const s = useShared(), { e } = data!
  // to and from approvals asked at the same time the line turns a corner; the + stays on the straight part
  const [path, x, y] = sourceX !== targetX && sourceY !== targetY && e.way === 'across' ? getSmoothStepPath({ sourceX, sourceY, sourcePosition: Position.Right, targetX, targetY, targetPosition: Position.Left }) : getStraightPath({ sourceX, sourceY, targetX, targetY })
  const on = s.path?.has(id), slot = e.slot, takes = slot && s.drag === slot.kind
  const words = { '': '', yes: tx('Yes'), no: tx('No'), off: tx('Switched off') }[e.label]
  const what = !slot ? '' : slot.kind === 'rule' ? tf('Add a rule at place {n}', { n: slot.at + 1 }) : tf('Add an approval at place {n}', { n: slot.at + 1 })
  const across = e.way === 'across'
  return <>
    <BaseEdge id={id} path={path} className={`cv-line${e.off || e.label === 'off' ? ' off' : ''}${on ? ' path' : ''}`} />
    <EdgeLabelRenderer>
      {words && <span className={`cv-word${on ? ' path' : ''}`} style={{ transform: `translate(${across ? '-50%' : '0'}, -50%) translate(${across ? x : x + 14}px, ${across ? y - 16 : y}px)` }}>{words}</span>}
      {slot && s.edit && <button type="button" className={`cv-plus nodrag nopan${takes ? ' takes' : ''}`} style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }} aria-label={what} title={what}
        onClick={ev => { ev.stopPropagation(); s.add(slot) }} data-testid={slot.kind === 'rule' ? `cv-add-rule-${slot.at}` : `cv-add-level-${slot.rule}-${slot.at}`}
        onDragOver={ev => { if (takes) { ev.preventDefault(); ev.dataTransfer.dropEffect = 'copy' } }} onDrop={ev => { ev.preventDefault(); s.add(slot, ev.dataTransfer) }}><Plus size={13} aria-hidden /></button>}
    </EdgeLabelRenderer>
  </>
}
const wide = (n: ChartNode) => n.kind === 'go' ? 130 : n.kind === 'join' ? JOIN_W : CARD_W
const NODES = { card: Card }, LINES = { line: Line }

export interface CanvasProps {
  step: StepInfo; /** the rules of this document, in order */ rules: ApprovalRule[]; /** names of the other documents' rules */ others: string[]; onRules: (rules: ApprovalRule[], key?: string) => void
  setup: Setup; /** a setup for one branch */ branchId: string | null; names: Names; ro: boolean; /** too narrow to draw on: shown, not changed */ narrow: boolean; creditAsks: boolean; reload: () => Promise<unknown>
  canUndo: boolean; canRedo: boolean; onUndo: () => void; onRedo: () => void
  tested: Tested | null; onTest: () => void; onTestClear: () => void; onReady: () => void; /** which setup the rules come from */ from: ReactNode; /** Save draft and Publish, for the full screen */ actions: ReactNode; toast: (t: 'ok' | 'err', m: string) => void
}
export default function Canvas(p: CanvasProps) { return <ReactFlowProvider><Studio {...p} /></ReactFlowProvider> }

function Studio({ step, rules, others, onRules, setup, branchId, names, ro, narrow, creditAsks, reload, canUndo, canRedo, onUndo, onRedo, tested, onTest, onTestClear, onReady, from, actions, toast }: CanvasProps) {
  const edit = !ro && !narrow
  const gate = step.gate!, docType = gate.docType
  const [sel, setSel] = useState('')
  const side = useSlide(), putSide = useRef(side.put)
  // a step picked on the chart is there to be read or changed: its settings slide back in
  useEffect(() => { if (sel) putSide.current(false) }, [sel])
  const [drag, setDrag] = useState<What | null>(null)
  const [full, setFull] = useState(false)
  const [groupFor, setGroupFor] = useState<{ rule: string; at: number } | null>(null)
  const [moved, setMoved] = useState<{ id: string; x: number; y: number } | null>(null)
  const flow = useReactFlow()
  const box = useRef<HTMLDivElement>(null)

  const chart = useMemo(() => chartOf(rules, creditAsks), [rules, creditAsks])
  const node = chart.nodes.find(n => n.id === sel)
  const taken = (id: string) => [...others, ...rules.filter(r => r.id !== id).map(r => r.name)].map(x => x.toLowerCase())
  const problemsOf = (r: ApprovalRule) => ruleFaults(r, taken(r.id))
  // a level's own problems show on that level, without the "Level 2: " in front that names it in the rule's list
  const plain = (m: string) => m.replace(/^[^:]+: /, '').replace(/^./, c => c.toUpperCase())
  const problems = (n: ChartNode) => n.kind === 'rule' ? problemsOf(n.rule!).filter(p => p.at === undefined).map(p => p.text) : n.kind === 'level' ? problemsOf(n.rule!).filter(p => p.at === n.levelAt!).map(p => plain(p.text)) : []
  const warnings = (n: ChartNode) => {
    if (n.kind === 'rule') { const h = hiddenBy(rules, n.ruleAt!); return h ? [tf('Never used: “{name}” above it already takes these documents.', { name: h.name })] : [] }
    if (n.kind !== 'level' || n.off) return []
    if (nobodyIn(n.level!, setup)) return [tx('Nobody is left in this approval, so it goes to the Owner.')]
    const none = noManager(n.level!, n.rule!, setup, branchId)
    return none.length ? [tf('No branch manager is set for {list}, so there it goes to the Owner. Set it under Approvers.', { list: none.join(', ') })] : []
  }
  const found = chart.nodes.flatMap(n => [...problems(n).map(m => ({ n, m, bad: true })), ...warnings(n).map(m => ({ n, m, bad: false }))])
  const hitId = tested ? tested.hit === null ? null : rules.find(r => r.name === tested.hit)?.id ?? (creditAsks ? 'credit' : null) : null
  const path = tested && !tested.elsewhere && (tested.hit === null || hitId) ? pathOf(chart, hitId) : null

  // a small chart needs no map; the buttons and the map never lie over a step when the whole chart is shown
  const map = !narrow && (full || chart.nodes.length > 16)
  /** The whole chart from the top left, as large as fits; on a phone it stays readable and is moved with a finger. */
  const show = useCallback((ms: number) => {
    const b = box.current; if (!b) return
    const w = Math.max(...chart.nodes.map(n => n.x + wide(n))), h = Math.max(...chart.nodes.map(n => n.y)) + CARD_H
    const zoom = Math.max(narrow ? 0.7 : 0.2, Math.min(1, (b.clientWidth - 68) / w, (b.clientHeight - (map ? 132 : 32)) / h))
    void flow.setViewport({ x: narrow ? 12 : Math.max(52, (b.clientWidth - w * zoom) / 2), y: 16 - 52 * zoom, zoom }, { duration: ms })
  }, [chart, map, narrow, flow])
  // the whole chart comes into view when another document is opened, the size changes or a step is added or taken away
  const shape = `${docType}|${full}|${narrow}|${chart.nodes.length}`, last = useRef('')
  useEffect(() => { if (last.current === shape) return; const h = setTimeout(() => { last.current = shape; show(200) }, 60); return () => clearTimeout(h) }, [shape, show])
  useEffect(() => { setSel(''); setMoved(null) }, [docType])

  const pick = (id: string) => { setSel(id); requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true })) }
  const freshRule = (): ApprovalRule => ({ id: newId(), name: freeName(tx('New rule'), [...others, ...rules.map(r => r.name)]), gate: gate.gate, active: true, conditions: {}, separate: true, levels: [newLevel()] })
  const room = () => { if (rules.length < MOST_RULES) return true; toast('err', tf('A document can have {n} rules.', { n: MOST_RULES })); return false }
  const roomIn = (rule: string) => { if ((rules.find(r => r.id === rule)?.levels.length ?? 0) < MOST_LEVELS) return true; toast('err', tf('A rule can have {n} approvals.', { n: MOST_LEVELS })); return false }
  const place = (rule: string, at: number, beside?: boolean) => placeFor(rules.find(r => r.id === rule)?.levels ?? [], at, beside)
  /** One of several approvals asked at the same time. */
  const sideOf = (n: ChartNode) => n.kind === 'level' && stagesOf(n.rule!.levels).some(s => s.length > 1 && s.includes(n.levelAt!))
  const add = (s: Slot, dt?: DataTransfer | null) => {
    setDrag(null)
    if (dt && dt.getData(DRAG) !== s.kind) return
    if (s.kind === 'rule') { if (!room()) return; const r = freshRule(); onRules(addRule(rules, s.at, r)); pick(ruleKey(r.id)) }
    else if (roomIn(s.rule)) { onRules(addLevel(rules, s.rule, s.at, newLevel(), s.beside)); pick(levelKey(s.rule, place(s.rule, s.at, s.beside))) }
  }
  /** From the palette with a click or Enter: after the step that is selected, otherwise at the end. */
  const addNext = (w: What) => {
    if (w === 'rule') { add({ kind: 'rule', at: node?.ruleAt !== undefined ? node.ruleAt + 1 : rules.length }); return }
    const r = node?.rule ?? rules.at(-1)
    if (!r) { toast('err', tx('Add a rule first. Its approvals go to the right of it.')); return }
    add({ kind: 'level', rule: r.id, at: node?.kind === 'level' ? node.levelAt! + 1 : node?.kind === 'rule' ? 0 : r.levels.length })
  }
  const remove = (n: ChartNode) => {
    if (n.kind === 'rule') { onRules(removeRule(rules, n.rule!.id)); setSel(''); toast('ok', tf('“{name}” removed. Undo brings it back.', { name: n.rule!.name })) }
    else if (n.kind === 'level') {
      if (n.rule!.levels.length < 2) { toast('err', tx('A rule keeps at least one approval. Remove the rule instead.')); return }
      onRules(removeLevel(rules, n.rule!.id, n.levelAt!)); pick(n.levelAt ? levelKey(n.rule!.id, n.levelAt - 1) : ruleKey(n.rule!.id))
    }
  }
  const twin = (n: ChartNode) => {
    if (n.kind === 'rule') { if (!room()) return; const r = copyRule(n.rule!, newId(), [...others, ...rules.map(x => x.name)]); onRules(addRule(rules, n.ruleAt! + 1, r)); pick(ruleKey(r.id)) }
    else if (n.kind === 'level' && roomIn(n.rule!.id)) { onRules(addLevel(rules, n.rule!.id, n.levelAt! + 1, structuredClone(n.level!), sideOf(n))); pick(levelKey(n.rule!.id, n.levelAt! + 1)) }
  }
  const copy = (n: ChartNode) => { clip.now = n.kind === 'rule' ? { kind: 'rule', rule: structuredClone(n.rule!) } : n.kind === 'level' ? { kind: 'level', level: structuredClone(n.level!) } : clip.now; if (n.kind === 'rule' || n.kind === 'level') toast('ok', tx('Copied. Paste it here or on another document.')) }
  const paste = () => {
    const c = clip.now; if (!c) return
    if (c.kind === 'rule') {
      if (!room()) return
      if (!fitsDoc(c.rule, docType, setup.catalog.fields)) { toast('err', tx('That rule asks something this document does not have.')); return }
      const r = { ...copyRule(c.rule, newId(), [...others, ...rules.map(x => x.name)]), gate: gate.gate }, at = node?.ruleAt !== undefined ? node.ruleAt + 1 : rules.length
      onRules(addRule(rules, at, r)); pick(ruleKey(r.id)); return
    }
    const r = node?.rule
    if (!r) { toast('err', tx('Pick the rule or approval to paste after.')); return }
    if (!roomIn(r.id)) return
    const at = node!.kind === 'level' ? node!.levelAt! + 1 : node!.kind === 'rule' ? 0 : r.levels.length
    onRules(addLevel(rules, r.id, at, structuredClone(c.level))); pick(levelKey(r.id, place(r.id, at)))
  }
  const shift = (n: ChartNode, by: -1 | 1) => {
    if (n.kind === 'rule') { const at = n.ruleAt! + by; if (at < 0 || at >= rules.length) return; onRules(moveRule(rules, n.rule!.id, at)); pick(n.id) }
    else if (n.kind === 'level') { const r = shiftLevel(rules, n.rule!.id, n.levelAt!, by); if (!r) return; onRules(r.rules); pick(levelKey(n.rule!.id, r.at)) }
  }
  /** A step let go on the chart goes to the nearest + it fits; the chart then lays itself out again. */
  const letGo = (id: string, x: number, y: number) => {
    setMoved(null); setDrag(null)
    const n = chart.nodes.find(q => q.id === id)!, cx = x + CARD_W / 2, cy = y + CARD_H / 2
    const at = (q: ChartNode) => ({ x: q.x + (q.kind === 'go' ? 0 : wide(q) / 2), y: q.y + CARD_H / 2 })
    const near = [...chart.edges.filter(e => e.slot?.kind === n.kind).map(e => { const a = at(chart.nodes.find(q => q.id === e.from)!), b = at(chart.nodes.find(q => q.id === e.to)!); return { s: e.slot!, d: Math.hypot((a.x + b.x) / 2 - cx, (a.y + b.y) / 2 - cy) } }),
      ...(n.kind === 'level' ? chart.nodes.filter(q => q.beside && q.id !== id).map(q => ({ s: q.beside!, d: Math.hypot(at(q).x - cx, q.y + CARD_H + 14 - cy) })) : [])].sort((a, b) => a.d - b.d)[0]
    // hardly moved: it stays where it was
    if (!near || near.d > 260 || (sideOf(n) && Math.hypot(n.x - x, n.y - y) < 60)) return
    if (near.s.kind === 'rule' && n.kind === 'rule') { const to = near.s.at > n.ruleAt! ? near.s.at - 1 : near.s.at; if (to !== n.ruleAt) onRules(moveRule(rules, n.rule!.id, to)); return }
    if (near.s.kind === 'level' && n.kind === 'level') {
      const same = near.s.rule === n.rule!.id, to = same && near.s.at > n.levelAt! ? near.s.at - 1 : near.s.at
      const next = moveLevel(rules, { rule: n.rule!.id, at: n.levelAt! }, { rule: near.s.rule, at: to, beside: near.s.beside })
      if (next && JSON.stringify(next) === JSON.stringify(rules)) return
      if (next) { onRules(next); setSel(levelKey(near.s.rule, to)) } else toast('err', n.rule!.levels.length < 2 ? tx('A rule keeps at least one approval. Remove the rule instead.') : tf('A rule can have {n} approvals.', { n: MOST_LEVELS }))
    }
  }

  const keys = (e: { target: EventTarget | null } & Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'preventDefault' | 'stopPropagation'>) => {
    if ((e.target as HTMLElement).closest('input, textarea, select, .modal-wrap')) return
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase()
    const doIt = (f: () => void) => { e.preventDefault(); e.stopPropagation(); f() }
    if (e.key === 'Escape') { if (sel) doIt(() => setSel('')); else if (full) doIt(() => setFull(false)); return }
    if (!edit) return
    if (mod && k === 'z') doIt(e.shiftKey ? onRedo : onUndo)
    else if (mod && k === 'y') doIt(onRedo)
    else if (mod && k === 'v') doIt(paste)
    else if (!node) return
    else if (mod && k === 'c') { if (!window.getSelection()?.toString()) doIt(() => copy(node)) }
    else if (mod && k === 'd') doIt(() => twin(node))
    else if (e.key === 'Delete' || e.key === 'Backspace') doIt(() => remove(node))
    else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowLeft')) doIt(() => shift(node, -1))
    else if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowRight')) doIt(() => shift(node, 1))
  }

  // after a step is removed or closed nothing holds the focus; the keys then still belong to the chart
  useEffect(() => {
    const h = (e: globalThis.KeyboardEvent) => { if (e.target === document.body && !document.querySelector('.modal-wrap, [role="dialog"]')) keys(e) }
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h)
  })

  const nodes: Step[] = chart.nodes.map(n => ({ id: n.id, type: 'card', data: { n, bad: problems(n), warn: warnings(n) }, position: moved?.id === n.id ? { x: moved.x, y: moved.y } : { x: n.x, y: n.y }, width: wide(n), height: CARD_H, measured: { width: wide(n), height: CARD_H }, selected: sel === n.id,
    draggable: edit && (n.kind === 'rule' || n.kind === 'level'), focusable: true, ariaLabel: n.kind === 'rule' ? tf('Rule {n}', { n: n.ruleAt! + 1 }) + `: ${n.rule!.name}. ${ruleWords(n.rule!, names)}` : n.kind === 'level' ? `${n.rule!.name}, ${tf('Approval {n}', { n: levelNo(n.rule!.levels, n.levelAt!) })}${sideOf(n) ? `, ${tx('At the same time')}` : ''}: ${levelPeople(n.level!, names).join(', ') || tx('Choose who approves')}` : n.kind === 'free' ? tx('No approval needed') : n.kind === 'go' ? tx('Approved') : n.kind === 'join' ? tx('Goes on when all of them have approved') : n.kind === 'credit' ? tx('Customer over credit limit?') : tf('{doc} is submitted', { doc: tx(gate.doc) }) }))
  const edges: Edge<{ e: ChartEdge }>[] = chart.edges.map(e => ({ id: e.id, type: 'line', source: e.from, target: e.to, sourceHandle: e.way, targetHandle: e.way === 'down' ? 'top' : 'left', data: { e }, focusable: false, selectable: false, ariaLabel: tx('Line of the chart') }))
  const shared: Shared = { edit, names, sel, path, tested, drag, add, docName: gate.doc }
  const lift = (w: What) => ({ draggable: true, onDragStart: (e: DragEvent) => { e.dataTransfer.setData(DRAG, w); e.dataTransfer.effectAllowed = 'copy'; setDrag(w) }, onDragEnd: () => setDrag(null), onClick: () => addNext(w) })
  const badN = found.filter(f => f.bad).length, warnN = found.length - badN

  return <Ctx.Provider value={shared}>
    <div className={`cv${full ? ' cv-full' : ''}`} data-testid="ps-canvas" onKeyDown={keys}>
      <div className="cv-bar">
        {edit && <span className="cv-steps" role="group" aria-label={tx('Steps to add')}>
          <button type="button" className="cv-step" title={tx('Drag it onto a + on the chart, or click to add it')} {...lift('rule')} data-testid="cv-new-rule"><HelpCircle size={15} aria-hidden /> {tx('Rule')}</button>
          <button type="button" className="cv-step" title={tx('Drag it onto a + on the chart, or click to add it')} {...lift('level')} data-testid="cv-new-level"><UserCheck size={15} aria-hidden /> {tx('Approval')}</button>
          <Btn size="sm" variant="ghost" icon={<LayoutTemplate size={15} />} onClick={onReady} data-testid="cv-ready">{tx('Ready-made')}</Btn>
        </span>}
        {edit && <span className="cv-steps">
          <button type="button" className="btn btn-ghost" disabled={!canUndo} onClick={onUndo} aria-label={tx('Undo')} title={tx('Undo')} data-testid="cv-undo"><Undo2 size={16} /></button>
          <button type="button" className="btn btn-ghost" disabled={!canRedo} onClick={onRedo} aria-label={tx('Redo')} title={tx('Redo')} data-testid="cv-redo"><Redo2 size={16} /></button>
        </span>}
        <span className="cv-check" role="status" data-testid="cv-check">{badN ? <Badge tone="red">{tf(badN === 1 ? '{n} thing to finish' : '{n} things to finish', { n: badN })}</Badge> : warnN ? <Badge tone="amber">{tf(warnN === 1 ? '{n} warning' : '{n} warnings', { n: warnN })}</Badge> : <Badge tone="green">{tx('No problems')}</Badge>}</span>
        {tested && <span className="cv-tested" data-testid="cv-tested"><FlaskConical size={14} aria-hidden /> {tested.elsewhere ? tf('Tested: this document follows {setup}, not the setup shown here', { setup: tested.elsewhere }) : tested.hit === null ? tx('Tested: no approval needed') : tf('Tested: “{name}” applies', { name: tested.hit })} <button type="button" className="link small" onClick={onTestClear} data-testid="cv-test-clear">{tx('Clear')}</button></span>}
        <span className="cv-right">
          {full && actions}
          <Btn size="sm" icon={<FlaskConical size={14} />} onClick={onTest} data-testid="cv-test">{tx('Test')}</Btn>
          {!narrow && <button type="button" className="btn btn-ghost" onClick={() => setFull(!full)} aria-pressed={full} aria-label={full ? tx('Leave full screen') : tx('Full screen')} title={full ? tx('Leave full screen') : tx('Full screen')} data-testid="cv-full">{full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button>}
        </span>
      </div>
      {from}
      {narrow && !ro && <p className="small muted" data-testid="cv-narrow">{tx('On a small screen the chart is only shown. Use the Simple view to change it.')}</p>}
      <div className={cx('cv-body', (!narrow || node) && side.off && 'cv-side-off')}>
        <div className={`cv-chart${drag ? ' cv-dragging' : ''}`} ref={box} dir="ltr" data-testid="cv-chart">
          <ReactFlow nodes={nodes} edges={edges} nodeTypes={NODES} edgeTypes={LINES} nodesConnectable={false} edgesFocusable={false} elementsSelectable deleteKeyCode={null} selectionKeyCode={null} multiSelectionKeyCode={null}
            minZoom={0.2} maxZoom={1.6} zoomOnScroll={full} preventScrolling={full} zoomOnDoubleClick={false}
            onNodeClick={(_, n) => setSel(n.id)} onPaneClick={() => setSel('')}
            onNodesChange={cs => { for (const c of cs) if (c.type === 'select' && c.selected) setSel(c.id) }}
            onNodeDragStart={(_, n) => setDrag((n.data as { n: ChartNode }).n.kind as What)} onNodeDrag={(_, n) => setMoved({ id: n.id, x: n.position.x, y: n.position.y })} onNodeDragStop={(_, n) => letGo(n.id, n.position.x, n.position.y)}
            ariaLabelConfig={{ 'controls.ariaLabel': tx('Chart buttons'), 'node.a11yDescription.default': tx('Press Enter to open it. Alt and an arrow key moves it. Delete removes it.'), 'controls.zoomIn.ariaLabel': tx('Zoom in'), 'controls.zoomOut.ariaLabel': tx('Zoom out'), 'controls.fitView.ariaLabel': tx('Show the whole chart'), 'minimap.ariaLabel': tx('Small map of the chart') }}>
            <Background gap={22} size={1.4} />
            <Controls showInteractive={false} onFitView={() => show(200)} position="bottom-left" />
            {map && <MiniMap pannable zoomable position="bottom-right" nodeClassName={n => `cv-mini-${(n.data as { n: ChartNode }).n.kind}`} style={{ width: 150, height: 96 }} />}
          </ReactFlow>
        </div>
        {(!narrow || node) && <SlideSide s={side} end stack={1100} label="Settings" away={tx('Slide the settings panel away')} back={tx('Slide the settings panel back')} testid="cv-panel"><aside className="cv-side" aria-label={tx('Settings of the step')} data-testid="cv-side">
          {!node ? <Overview rules={rules} names={names} found={found} onPick={pick} edit={edit} creditAsks={creditAsks} onReady={onReady} />
            : <><header><h3>{node.kind === 'rule' ? tf('Rule {n}', { n: node.ruleAt! + 1 }) : node.kind === 'level' ? tf('Approval {n}', { n: levelNo(node.rule!.levels, node.levelAt!) }) : node.kind === 'credit' ? tx('Built in') : node.kind === 'join' ? tx('Come together') : node.kind === 'start' ? tx('Start') : tx('End')}</h3>
              <button type="button" className="btn btn-ghost" onClick={() => setSel('')} aria-label={tx('Close')} data-testid="cv-side-close"><X size={16} /></button></header>
              {edit && (node.kind === 'rule' || node.kind === 'level') && <div className="cv-acts">
                {node.kind === 'rule' ? <>{node.ruleAt! > 0 && <button type="button" className="btn btn-ghost" onClick={() => shift(node, -1)} aria-label={tx('Move up')} title={tx('Move up')} data-testid="cv-move-back"><ArrowUp size={15} /></button>}
                  {node.ruleAt! < rules.length - 1 && <button type="button" className="btn btn-ghost" onClick={() => shift(node, 1)} aria-label={tx('Move down')} title={tx('Move down')} data-testid="cv-move-on"><ArrowDown size={15} /></button>}</>
                  : <>{shiftLevel(rules, node.rule!.id, node.levelAt!, -1) && <button type="button" className="btn btn-ghost" onClick={() => shift(node, -1)} aria-label={tx('Ask earlier')} title={tx('Ask earlier')} data-testid="cv-move-back"><ArrowLeft size={15} /></button>}
                  {shiftLevel(rules, node.rule!.id, node.levelAt!, 1) && <button type="button" className="btn btn-ghost" onClick={() => shift(node, 1)} aria-label={tx('Ask later')} title={tx('Ask later')} data-testid="cv-move-on"><ArrowRight size={15} /></button>}</>}
                {node.beside && <button type="button" className="btn btn-ghost" onClick={() => add(node.beside!)} aria-label={tx('Add an approval at the same time')} title={tx('Add an approval at the same time')} data-testid="cv-beside"><Split size={15} /></button>}
                <button type="button" className="btn btn-ghost" onClick={() => twin(node)} aria-label={tx('Duplicate')} title={tx('Duplicate')} data-testid="cv-twin"><Copy size={15} /></button>
                {(node.kind === 'rule' || node.rule!.levels.length > 1) && <button type="button" className="btn btn-ghost" onClick={() => remove(node)} aria-label={tx('Remove')} title={tx('Remove')} data-testid="cv-remove"><Trash2 size={15} /></button>}
              </div>}
              {[...problems(node), ...warnings(node)].map(m => <p key={m} className="small ps-problems" data-testid="cv-problem">{m}</p>)}
              {!edit ? <Words node={node} names={names} />
                : node.kind === 'rule' ? <div className="cv-form" key={node.id}>
                  <Field label="Rule name" required wide><input value={node.rule!.name} maxLength={80} onChange={e => onRules(changeRule(rules, { ...node.rule!, name: e.target.value }), `name:${node.id}`)} data-testid="cv-name" /></Field>
                  <Field label="Rule is"><select value={node.rule!.active ? 'on' : 'off'} onChange={e => onRules(changeRule(rules, { ...node.rule!, active: e.target.value === 'on' }))} data-testid="cv-active"><option value="on">{onWord()}</option><option value="off">{tx('Off (kept, not used)')}</option></select></Field>
                  <h4>{tx('When does it apply?')}</h4>
                  <p className="small muted">{tx('Every condition you fill in must hold. Leave all empty to send every document for approval.')}</p>
                  <RuleWhen r={node.rule!} docType={docType} setup={setup} onChange={r => onRules(changeRule(rules, r), `when:${node.id}`)} />
                  <RuleFlags r={node.rule!} onChange={r => onRules(changeRule(rules, r))} /></div>
                : node.kind === 'level' ? <div className="cv-form" key={node.id}><LevelFields docType={docType} l={node.level!} no={node.levelAt! + 1} setup={setup} onChange={p => onRules(changeLevel(rules, node.rule!.id, node.levelAt!, p), 'name' in p || 'min' in p || 'escalateAfterHours' in p ? `level:${node.id}:${Object.keys(p)[0]}` : '')} onNewGroup={() => setGroupFor({ rule: node.rule!.id, at: node.levelAt! })} /></div>
                : <Words node={node} names={names} />}</>}
        </aside></SlideSide>}
      </div>
      {groupFor && <GroupPop setup={setup} onClose={() => setGroupFor(null)} onSaved={async id => { await reload(); const l = rules.find(r => r.id === groupFor.rule)?.levels[groupFor.at]; onRules(changeLevel(rules, groupFor.rule, groupFor.at, { groups: [...(l?.groups ?? []), id] })); setGroupFor(null) }} />}
    </div>
  </Ctx.Provider>
}

/** A step in words, for whoever may only look. */
function Words({ node, names }: { node: ChartNode; names: Names }) {
  if (node.kind === 'start') return <p className="small">{tx('The rules are asked from the top. The first one that fits decides who approves.')}</p>
  if (node.kind === 'free') return <p className="small">{tx('No rule fits the document, so it goes ahead without approval.')}</p>
  if (node.kind === 'join') return <p className="small">{tx('These approvals are asked at the same time. The document goes on when all of them have approved. If one rejects it or sends it back, it stops for all.')}</p>
  if (node.kind === 'go') return <p className="small">{tx('Everyone has approved. The person who raised the document takes the next step.')}</p>
  if (node.kind === 'credit') return <p className="small">{tx('The credit limit rule is set to “Send for approval”. An order over the limit that no rule above takes goes to Finance.')}</p>
  if (node.kind === 'rule') return <><b dir="auto">{node.rule!.name}</b><p className="small">{tx('Applies when')}: {ruleWords(node.rule!, names)}</p></>
  return <><b dir="auto">{levelPeople(node.level!, names).join(', ')}</b><p className="small">{node.level!.need === 'all' ? tx('All must approve') : node.level!.need === 'min' ? tf('At least {n} people', { n: node.level!.min ?? 0 }) : tx('Any one of them')}</p></>
}

/** Nothing picked: what the chart says in words, and what still needs attention. */
function Overview({ rules, names, found, onPick, edit, creditAsks, onReady }: { rules: ApprovalRule[]; names: Names; found: { n: ChartNode; m: string; bad: boolean }[]; onPick: (id: string) => void; edit: boolean; creditAsks: boolean; onReady: () => void }) {
  return <div data-testid="cv-overview">
    <h3>{tx('In words')}</h3>
    {!rules.length && !creditAsks && <><p className="small muted">{tx('No rules yet: these documents need no approval.')}</p>{edit && <Btn size="sm" icon={<LayoutTemplate size={14} />} onClick={onReady} data-testid="cv-ready-empty">{tx('Start from a ready-made approval')}</Btn>}</>}
    <ol className="small cv-words">{rules.map((r, i) => r.active && <li key={r.id} value={i + 1}><button type="button" className="link small" onClick={() => onPick(ruleKey(r.id))}>{r.name || tx('No name yet')}</button>: {ruleWords(r, names)} → {stagesOf(r.levels).map(s => { const w = s.map(k => levelPeople(r.levels[k]!, names).join(r.levels[k]!.need === 'all' ? ` ${tx('and')} ` : ` ${tx('or')} `) || '?'); return w.length > 1 ? `${tx('At the same time')}: ${w.join(' + ')}` : w[0]! }).join(` ${tx('then')} `)}</li>)}</ol>
    {(rules.some(r => r.active) || creditAsks) && <p className="small muted">{tx('Otherwise: no approval is needed.')}</p>}
    {found.length > 0 && <><h3>{tx('To look at')}</h3><ul className="small cv-found" data-testid="cv-found">{found.map((f, i) => <li key={i} className={f.bad ? 'bad' : ''}><button type="button" className="link small" onClick={() => onPick(f.n.id)}>{f.n.rule?.name}{f.n.kind === 'level' ? `, ${tf('Approval {n}', { n: levelNo(f.n.rule!.levels, f.n.levelAt!) })}` : ''}</button>: {f.m}</li>)}</ul></>}
    {edit && <p className="small muted">{tx('Click a step to set it. Drag a step to move it, or drop Rule or Approval on a +.')}</p>}
  </div>
}
