/* The designer of a print template (Settings, Print Templates): the page on one side, as it prints, and what can be changed on the
   other. A part of the page is picked by clicking it and moved by dragging it, or with the arrow buttons on a phone and by keyboard. */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Columns2, Plus, Redo2, Save, Trash2, Undo2, X } from 'lucide-react'
import { QrChoice } from '../components/ContactChoices'
import { PaperSheet } from '../components/PaperSheet'
import { RichText, type RichBox } from '../components/RichText'
import { Btn, Field, Modal, useFocusInside } from '../components/ui'
import { useBackLayer } from '../lib/backLayer'
import { useApp } from '../lib/store'
import { holdUnsaved } from '../lib/unsavedDrafts'
import { t as tx, tf, isRtl, joinList } from '../lib/i18n'
import { companyPaper } from '../lib/paperView'
import { samplePaper } from '../lib/samplePaper'
import { loadTemplateFonts } from '../lib/fonts'
import { COMPANY_FIELDS, ownWords, partyList } from '../lib/templatePage'
import { BLOCKS, BLOCK_LOOKS, DOC_KINDS, TABLE_LOOKS, TEMPLATE_FONTS, addBlock, arrange, besideAbove, blockName, blocksOf, canBeside, cellShare, editBlock, editRow, freeOwn, kindName, mayHide, nameProblem, newOrder, ownPart, placeBlock, readLayout, removeBlock, shareCell, stepBlock, swapCell, taxGaps, usedFor, whereIs, withTemplate, type Block, type PaperLayout, type PaperTemplate, type Side } from '../lib/paperTemplate'
import { PAPER_COLOURS } from '../components/paperColours'
import { useTemplates } from './PrintTemplates'
import { picturesOn, type Paper } from '../lib/customerPaper'

const kindOf = (id: string) => id.replace(/\d$/, '')
type Tab = 'parts' | 'page' | 'columns'
type Set = (p: Partial<PaperLayout>, mark?: string) => void

export function TemplateDesigner({ saved, onClose }: { saved: PaperTemplate; onClose: () => void }) {
  const { idx, busy } = useApp()
  const T = useTemplates(), c = idx.data.company
  const [base, setBase] = useState<PaperTemplate>(() => ({ ...saved, layout: readLayout(saved.layout) }))
  const [t, setT] = useState(base)
  const [past, setPast] = useState<PaperTemplate[]>([]), [next, setNext] = useState<PaperTemplate[]>([])
  const last = useRef({ mark: '', at: 0 })
  const used = usedFor(c, saved.id)
  const [kind, setKind] = useState(used[0] ?? 'tax-invoice')
  const [tab, setTab] = useState<Tab>('parts')
  const [sel, setSel] = useState('')
  const [asking, setAsking] = useState(false), [saving, setSaving] = useState(false)
  const box = useRef<HTMLDivElement>(null), page = useRef<HTMLDivElement>(null)
  useFocusInside(box)
  const dirty = JSON.stringify(t) !== JSON.stringify(base)
  const close = () => dirty ? setAsking(true) : onClose()
  // Close pressed while a save is on its way waits for it: saved, the designer closes; refused, it asks (31 Dec: Close right
  // after Save left the designer open)
  const question = asking && dirty && !saving
  const done = useRef(onClose)
  useEffect(() => { done.current = onClose })
  useEffect(() => { if (asking && !dirty && !saving) done.current() }, [asking, dirty, saving])
  useBackLayer(close, !question)
  useEffect(() => dirty ? holdUnsaved() : undefined, [dirty])
  useEffect(() => { void loadTemplateFonts([t.layout.font]) }, [t.layout.font])

  /** One change, one step of Undo; typing in one box or sliding one slider is one change. */
  const change = useCallback((p: Partial<PaperTemplate>, mark = '') => {
    const now = Date.now(), same = !!mark && last.current.mark === mark && now - last.current.at < 1500
    last.current = { mark, at: now }
    if (!same) setPast(x => [...x.slice(-99), t])
    setNext([]); setT({ ...t, ...p })
  }, [t])
  const set: Set = (p, mark) => change({ layout: { ...t.layout, ...p } }, mark)
  const undo = () => { const was = past.at(-1); if (!was) return; last.current.mark = ''; setPast(past.slice(0, -1)); setNext([t, ...next]); setT(was) }
  const redo = () => { const to = next[0]; if (!to) return; last.current.mark = ''; setNext(next.slice(1)); setPast([...past, t]); setT(to) }

  const std = useMemo(() => companyPaper(c), [c])
  const paper = useMemo(() => samplePaper(idx.data, kind, std.ageing), [idx.data, kind, std.ageing])
  const s = useMemo(() => withTemplate(std, t), [std, t])
  const L = t.layout, rows = L.rows, on = blocksOf(rows)
  const at = sel ? whereIs(rows, sel) : null
  const pick = (id: string) => { setSel(id); if (id) setTab('parts') }
  const wrong = nameProblem(t.name, T.list.filter(x => x.id !== t.id))
  const gaps = taxGaps(L, used.length ? used : [kind])
  const save = async () => {
    setSaving(true)
    const r = await T.save({ ...t, rev: base.rev }, [], tf('{name} saved.', { name: t.name.trim() }))
    // what was changed while it was being saved stays, still to be saved
    if (r) { const b = { ...r, layout: readLayout(r.layout) }; setBase(b); setT(now => now === t ? b : { ...now, rev: b.rev }) }
    setSaving(false)
  }
  const drop = (id: string, target: string, side: Side) => { const r = placeBlock(rows, id, target, side); if (r !== rows) set({ rows: r }) }
  const drag = useDrag(page, pick, drop)
  const extra = `[data-b]{cursor:grab}[data-b]:hover{outline:.3mm dashed #0d9488;outline-offset:1mm}${sel && at ? `[data-b="${sel}"]{outline:.5mm solid #0d9488!important;outline-offset:1mm}` : ''}${drag ? `[data-b="${drag}"]{opacity:.4}` : ''}.pt-logo.pt-none{display:block;border:.3mm dashed #8b9796;padding:4mm;text-align:center;color:#566463}.pt-logo.pt-none::after{content:"Logo"}.pt-row.pt-none:has(>.pt-cell>.pt-logo){display:grid}`
  const keys = (e: React.KeyboardEvent) => {
    if (question) return
    if (e.key === 'Escape') { e.stopPropagation(); if (sel) setSel(''); else close(); return }
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || (e.target as HTMLElement).closest('input[type=text],[contenteditable=true],textarea')) return
    e.preventDefault(); if (e.shiftKey) redo(); else undo()
  }
  return createPortal(<div className="modal-wrap doc-view td" onKeyDown={keys}>
    <div className="doc-screen" role="dialog" aria-modal="true" aria-label={tf('Design {name}', { name: t.name })} ref={box} tabIndex={-1} data-testid="td">
      <header className="doc-bar">
        <div className="td-name"><input type="text" maxLength={60} value={t.name} aria-label={tx('Template name')} aria-invalid={!!wrong || undefined} onChange={e => change({ name: e.target.value }, 'name')} data-testid="td-name" />
          <select value={kind} aria-label={tx('Document shown')} onChange={e => setKind(e.target.value)} data-testid="td-kind">{DOC_KINDS.map(g => <optgroup key={g.group} label={tx(g.group)}>{g.kinds.map(([k, n]) => <option key={k} value={k}>{tx(n)}</option>)}</optgroup>)}</select></div>
        <div className="doc-acts">
          <Btn icon={<Undo2 size={16} />} disabled={!past.length} onClick={undo} data-testid="td-undo">Undo</Btn>
          <Btn icon={<Redo2 size={16} />} disabled={!next.length} onClick={redo} data-testid="td-redo">Redo</Btn>
          <Btn variant="primary" icon={<Save size={16} />} disabled={busy || !dirty || !!wrong} onClick={() => void save()} data-testid="td-save">Save template</Btn>
          <button type="button" className="icon-btn" aria-label={tx('Close')} onClick={close} data-testid="doc-close"><X size={18} /></button>
        </div>
      </header>
      <div className="doc-work">
        <div className="doc-desk">
          <p className="td-hint small muted">{tx('Click a part of the page to change it. Drag it to move it.')}</p>
          <PaperSheet paper={paper} s={s} extra={extra} host={page} testid="td-page" />
        </div>
        <aside className="doc-custom" aria-label={tx('Design')} data-testid="td-panel">
          <div className="td-tabs" role="tablist">{([['parts', 'Parts'], ['columns', 'Columns'], ['page', 'Page']] as const).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => { setTab(k); if (k !== 'parts') setSel('') }} data-testid={`td-tab-${k}`}>{tx(l)}</button>)}</div>
          {wrong && <p className="small bad-text" role="alert" data-testid="td-name-error">{tx(wrong)}</p>}
          {gaps.length > 0 && <div className="td-warn small" role="status" data-testid="td-tax"><b>{tx('A UAE tax invoice needs these, and this template leaves them out:')}</b><ul>{gaps.map(g => <li key={g}>{tx(g)}</li>)}</ul></div>}
          {tab === 'page' && <PageTab t={t} change={change} set={set} />}
          {tab === 'columns' && <ColumnsTab paper={paper} L={L} set={set} />}
          {tab === 'parts' && (at ? <PartPanel key={sel} id={sel} block={at.block} paper={paper} t={t} change={change} set={set} back={() => setSel('')} pick={pick} />
            : <PartsList L={L} paper={paper} logo={!!c.logo} pick={pick} add={id => { set({ rows: addBlock(rows, id) }); setSel(id) }} on={on} />)}
          <div className="doc-custom-foot"><p className="small muted">{used.length ? tf('Used for: {list}.', { list: joinList(used.length > 3 ? [...used.slice(0, 3).map(k => tx(kindName(k))), tf('{n} more', { n: used.length - 3 })] : used.map(k => tx(kindName(k)))) }) : tx('No document uses it yet. Choose it for a document on the Print Templates screen.')}</p></div>
        </aside>
      </div>
      {question && <Modal ask title="Save the changes to this template?" onClose={() => setAsking(false)} testid="td-leave" actions={<>
        <Btn variant="primary" disabled={busy || !!wrong} onClick={() => void T.save({ ...t, rev: base.rev }, [], tf('{name} saved.', { name: t.name.trim() })).then(r => { if (r) onClose() })} data-testid="td-leave-save">Save and close</Btn>
        <Btn variant="danger" onClick={onClose} data-testid="td-leave-discard">Discard changes</Btn><Btn onClick={() => setAsking(false)} data-testid="td-leave-stay">Keep editing</Btn></>}>
        <p>{wrong ? tx(wrong) : tx('Your changes are not saved yet.')}</p></Modal>}
    </div>
  </div>, document.body)
}

/** Dragging a part with the mouse or a pen. A finger scrolls the page, so on a phone the arrows move parts. Returns the part being dragged. */
function useDrag(page: React.RefObject<HTMLDivElement | null>, pick: (id: string) => void, drop: (id: string, target: string, side: Side) => void): string {
  const [dragging, setDragging] = useState('')
  const now = useRef({ pick, drop }); useEffect(() => { now.current = { pick, drop } })
  useEffect(() => {
    const host = page.current!, blockAt = (e: Event) => (e.composedPath().find(n => n instanceof HTMLElement && n.dataset.b) as HTMLElement | undefined)
    let from: { id: string; x: number; y: number; on: boolean; ptr: number } | null = null, to: { id: string; side: Side } | null = null
    const line = document.createElement('div'), ghost = document.createElement('div'); line.className = 'td-drop'; ghost.className = 'td-ghost'
    const end = () => { from = null; to = null; line.remove(); ghost.remove(); setDragging('') }
    const down = (e: PointerEvent) => { const b = blockAt(e); if (!b || e.button !== 0 || e.pointerType === 'touch') return; e.preventDefault(); from = { id: b.dataset.b!, x: e.clientX, y: e.clientY, on: false, ptr: e.pointerId } }
    const move = (e: PointerEvent) => {
      if (!from) return
      if (!from.on) { if (Math.hypot(e.clientX - from.x, e.clientY - from.y) < 6) return; from.on = true; setDragging(from.id); ghost.textContent = tx(blockName(from.id)); (host.closest('.doc-screen') ?? document.body).append(line, ghost) }
      ghost.style.left = `${e.clientX + 14}px`; ghost.style.top = `${e.clientY + 10}px`
      // near the top or the bottom of the desk, the page scrolls on
      const desk = host.closest<HTMLElement>('.doc-desk')!, d = desk.getBoundingClientRect()
      if (e.clientY < d.top + 40) desk.scrollTop -= 14; else if (e.clientY > d.bottom - 40) desk.scrollTop += 14
      const spot = dropAt(host.shadowRoot!, from.id, e.clientX, e.clientY)
      to = spot
      line.style.display = spot ? '' : 'none'
      if (spot) Object.assign(line.style, { left: `${spot.r[0]}px`, top: `${spot.r[1]}px`, width: `${spot.r[2]}px`, height: `${spot.r[3]}px` })
    }
    const up = () => { if (!from) return; const { id, on } = from, spot = to; end(); if (!on) now.current.pick(id); else if (spot) { now.current.drop(id, spot.id, spot.side); now.current.pick(id) } }
    const tap = (e: MouseEvent) => { const b = blockAt(e); if (b && (e as PointerEvent).pointerType === 'touch') now.current.pick(b.dataset.b!); else if (!b) now.current.pick('') }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && from?.on) { e.stopPropagation(); end() } }
    host.addEventListener('pointerdown', down); host.addEventListener('click', tap)
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', end); window.addEventListener('keydown', esc, true)
    return () => { line.remove(); ghost.remove(); host.removeEventListener('pointerdown', down); host.removeEventListener('click', tap); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', end); window.removeEventListener('keydown', esc, true) }
  }, [page])
  return dragging
}
/** Where a part would land: beside the nearest part when the pointer is at its left or right edge, else above or below it, or in a row of its own between two rows. */
function dropAt(root: ShadowRoot, id: string, x: number, y: number): { id: string; side: Side; r: [number, number, number, number] } | null {
  const all = Array.from(root.querySelectorAll<HTMLElement>('[data-b]')).filter(e => e.dataset.b !== id && e.offsetParent !== null && e.getClientRects().length)
  let best: HTMLElement | null = null, near = Infinity
  for (const e of all) { const b = e.getBoundingClientRect(), far = Math.hypot(Math.max(b.left - x, 0, x - b.right), Math.max(b.top - y, 0, y - b.bottom) * 1.5); if (far < near) { near = far; best = e } }
  if (!best) return null
  const b = best.getBoundingClientRect(), row = best.closest('.pt-row')!, w = row.getBoundingClientRect(), target = best.dataset.b!, T = 4
  const whole = (above: boolean) => ({ id: target, side: (above ? 'row-above' : 'row-below') as Side, r: [w.left, above ? w.top - T / 2 : w.bottom - T / 2, w.width, T] as [number, number, number, number] })
  if (id === 'lines' || target === 'lines') return whole(y < b.top + b.height / 2)
  const many = row.querySelectorAll('.pt-cell').length > 1, edge = Math.min(12, w.height / 4)
  if (many && (y < w.top + edge || y > w.bottom - edge)) return whole(y < w.top + edge)
  const part = (x - b.left) / Math.max(1, b.width), tall = Math.max(b.height, 14)
  if (part < 0.22 || part > 0.78) { const left = part < 0.22; return { id: target, side: left ? 'left' : 'right', r: [left ? b.left - T : b.right, b.top, T, tall] } }
  const up = y < b.top + b.height / 2
  return { id: target, side: up ? 'above' : 'below', r: [b.left, up ? b.top - T : b.bottom, b.width, T] }
}

/* ---------- the panels ---------- */
const Range = ({ label, value, min, max, step = 1, unit, onChange, id }: { label: string; value: number; min: number; max: number; step?: number; unit: string; onChange: (n: number) => void; id: string }) =>
  <label className="td-range"><span>{tx(label)}</span><input type="range" min={min} max={max} step={step} value={value} onChange={e => onChange(Number(e.target.value))} data-testid={id} /><output>{value}{unit === '%' ? '%' : ` ${tx(unit)}`}</output></label>
/** Left as a side of the page: in the Arabic list the word Left is what is left over (a quantity). */
const side = (label: string) => label === 'Left' && isRtl() ? 'يسار' : tx(label)
const Seg = <T extends string>({ label, value, list, onChange, id }: { label: string; value: T; list: readonly (readonly [T, string])[]; onChange: (v: T) => void; id: string }) =>
  <fieldset><legend>{tx(label)}</legend><div className={`seg td-seg${id === 'td-align' ? ' td-sides' : ''}`}>{list.map(([k, l]) => <button key={k} type="button" aria-pressed={value === k} className={value === k ? 'on' : ''} onClick={() => onChange(k)} data-testid={`${id}-${k}`}>{side(l)}</button>)}</div></fieldset>
const Tick = ({ on, label, id, onChange }: { on: boolean; label: string; id: string; onChange: (on: boolean) => void }) => <label className="check"><input type="checkbox" checked={on} onChange={e => onChange(e.target.checked)} data-testid={id} /> {tx(label)}</label>
const flip = (list: string[], k: string, on: boolean) => on ? list.filter(x => x !== k) : [...list.filter(x => x !== k), k]

function PartsList({ L, paper, logo, pick, add, on }: { L: PaperLayout; paper: Paper; logo: boolean; pick: (id: string) => void; add: (id: string) => void; on: string[] }) {
  const has = hasPart(paper, logo), left = BLOCKS.filter(([k]) => !on.includes(k)), text = freeOwn(L.rows, 'text'), line = freeOwn(L.rows, 'line')
  return <>
    <fieldset><legend>{tx('On the page, from top to bottom')}</legend>
      <ul className="td-list" data-testid="td-parts">{L.rows.map(r => <li key={r.cells[0].items[0].id} className={r.cells.length > 1 ? 'td-beside' : undefined}>{r.cells.map(cell => <div key={cell.items[0].id}>{cell.items.map(b =>
        <button key={b.id} type="button" className="td-part" onClick={() => pick(b.id)} data-testid={`td-part-${b.id}`}><span>{tx(blockName(b.id))}</span>{has[b.id] === false && <small>{tx('empty here')}</small>}</button>)}</div>)}</li>)}</ul>
      <p className="small muted">{tx('A part marked empty here has nothing to show on this document, so it takes no room.')}</p></fieldset>
    <fieldset><legend>{tx('Add a part')}</legend><div className="td-add">
      {left.map(([k, n]) => <Btn key={k} size="sm" icon={<Plus size={14} />} onClick={() => add(k)} data-testid={`td-add-${k}`}>{n}</Btn>)}
      {text && <Btn size="sm" icon={<Plus size={14} />} onClick={() => add(text)} data-testid="td-add-text">Your own text</Btn>}
      {line && <Btn size="sm" icon={<Plus size={14} />} onClick={() => add(line)} data-testid="td-add-line">Dividing line</Btn>}</div></fieldset>
  </>
}
/** Which parts have something to show on the document on the screen. */
const hasPart = (p: Paper, logo: boolean): Record<string, boolean> => ({ logo, facts: p.facts.length > 0, summary: !!p.summary, figures: !!p.figures?.length, totals: p.totals.length > 0, words: !!p.words, qr: !!p.qr, aging: !!p.aging, bank: !!p.seller.bank?.trim(), message: !!p.message, terms: !!p.seller.terms?.trim(), signature: !!p.signatures?.length, address: !!p.seller.address?.trim(), phone: !!p.seller.phone?.trim(), email: !!p.seller.email?.trim() })

type FieldRow = { key: string; label: string; fixed?: boolean }
/** Ticks, own names and order of the details in a part. */
function Fields({ list, block, off, L, set, order }: { list: FieldRow[]; block: string; off: string[]; L: PaperLayout; set: Set; /** the name its order is kept under; none: the order is fixed */ order?: string }) {
  const shown = order ? arrange(list, L.order[order], f => f.key) : list
  const move = (i: number, d: number) => { const k = shown.map(f => f.key);[k[i], k[i + d]] = [k[i + d], k[i]]; set({ order: { ...L.order, [order!]: newOrder(k, L.order[order!]) } }) }
  return <fieldset><legend>{tx('Details')}</legend>{shown.map((f, i) => { const k = `${block}:${f.key}`, isOn = !off.includes(k)
    return <div key={f.key} className={isOn ? 'td-field' : 'td-field off'}><input type="checkbox" checked={isOn} disabled={f.fixed} aria-label={tf('Show {name}', { name: tx(f.label) })} onChange={e => set({ off: flip(L.off, k, e.target.checked) })} data-testid={`td-on-${k}`} />
      <input type="text" maxLength={80} value={L.labels[k] ?? ''} placeholder={block === 'company' ? tx(f.label) : f.label} aria-label={tf('Your own words for {name}', { name: tx(f.label) })} onChange={e => set({ labels: { ...L.labels, [k]: e.target.value } }, `label:${k}`)} data-testid={`td-label-${k}`} />
      {order && <><button type="button" className="icon-btn" disabled={!i} aria-label={tf('Move {name} up', { name: tx(f.label) })} onClick={() => move(i, -1)} data-testid={`td-up-${k}`}><ArrowUp size={15} /></button>
        <button type="button" className="icon-btn" disabled={i === shown.length - 1} aria-label={tf('Move {name} down', { name: tx(f.label) })} onClick={() => move(i, 1)} data-testid={`td-down-${k}`}><ArrowDown size={15} /></button></>}</div> })}
    <p className="small muted">{tx('Type your own words over a name to change it on paper.')}</p></fieldset>
}
const Words = ({ label, k, std, L, set }: { label: string; k: string; std: string; L: PaperLayout; set: Set }) => <Field label={label} help={false}><input type="text" maxLength={80} value={L.labels[k] ?? ''} placeholder={std} onChange={e => set({ labels: { ...L.labels, [k]: e.target.value } }, `label:${k}`)} data-testid={`td-label-${k}`} /></Field>

function PartPanel({ id, block, paper, t, change, set, back, pick }: { id: string; block: Block; paper: Paper; t: PaperTemplate; change: (p: Partial<PaperTemplate>, mark?: string) => void; set: Set; back: () => void; pick: (id: string) => void }) {
  const { idx } = useApp()
  const L = t.layout, rows = L.rows, at = whereIs(rows, id)!, kind = kindOf(id), edit = (p: Partial<Block>, mark?: string) => set({ rows: editBlock(rows, id, p) }, mark)
  const text = useRef<RichBox>(null), cells = at.row.cells.length, plain = kind === 'lines' || kind === 'line'
  const move = (to: typeof rows, icon: ReactNode, label: string, tid: string, wide = false) => <Btn size="sm" className={wide ? 'wide' : undefined} icon={icon} disabled={to === rows} onClick={() => set({ rows: to })} data-testid={`td-move-${tid}`}>{side(label)}</Btn>
  const heading: Record<string, [string, string]> = { words: ['words', 'Amount in words'], bank: ['bank', 'Bank details'], message: ['message', 'Please note'], terms: ['terms', 'Notes and terms'] }
  const missing = kind === 'logo' && !idx.data.company.logo ? 'There is no logo yet. Add it in Settings, Company Profile.' : kind === 'bank' && !idx.data.company.printBank?.trim() ? 'There are no bank details yet. Add them in Settings, Company Profile.' : kind === 'terms' && !idx.data.company.printNotes?.trim() ? 'There are no notes and terms yet. Add them in Settings, Company Profile.'
    : (kind === 'address' || kind === 'phone' || kind === 'email') && !paper.seller[kind]?.trim() ? 'It is not filled in yet. Add it in Settings, Company Profile.' : ''
  return <div data-testid="td-part">
    <div className="td-head"><button type="button" className="icon-btn" aria-label={tx('All parts')} title={tx('All parts')} onClick={back} data-testid="td-back"><ArrowLeft size={17} /></button><h3>{tx(blockName(id))}</h3>
      {id !== 'lines' && <Btn size="sm" icon={<Trash2 size={14} />} onClick={() => { set({ rows: removeBlock(rows, id) }); pick('') }} data-testid="td-remove">Take off</Btn>}</div>
    {missing && <p className="small bad-text">{tx(missing)}</p>}
    <div className="td-moves td-sides" role="group" aria-label={tx('Move')}>
      {move(stepBlock(rows, id, -1), <ArrowUp size={15} />, 'Up', 'up')}{move(stepBlock(rows, id, 1), <ArrowDown size={15} />, 'Down', 'down')}
      {move(swapCell(rows, id, -1), <ArrowLeft size={15} />, 'Left', 'left')}{move(swapCell(rows, id, 1), <ArrowRight size={15} />, 'Right', 'right')}
      {canBeside(rows, id) && move(besideAbove(rows, id), <Columns2 size={15} />, 'Beside the row above', 'beside', true)}</div>
    {kind === 'title' && <Words label="Title on this document" k={`title:${paper.kind}`} std={paper.title[0]} L={L} set={set} />}
    {kind === 'number' && <Words label="Words before the number" k="number" std={tx('None')} L={L} set={set} />}
    {heading[kind] && <Words label="Heading" k={heading[kind][0]} std={heading[kind][1]} L={L} set={set} />}
    {kind === 'message' && <><Field label="Closing message" help={false}><RichText rows={3} maxLength={1000} value={t.message} placeholder={paper.message ?? ''} onChange={message => { if (message !== t.message) change({ message }, 'message') }} data-testid="td-message" /></Field><p className="small muted">{tx('Leave it blank to keep each document’s own message.')}</p></>}
    {kind === 'text' && <><Field label="Your own text" help={false}><RichText rows={4} maxLength={1000} box={text} value={L.texts[id] ?? ''} onChange={v => { if (v !== (L.texts[id] ?? '')) set({ texts: { ...L.texts, [id]: v } }, `text:${id}`) }} data-testid="td-text" /></Field>
      <fieldset><legend>{tx('Put in from the document')}</legend><div className="td-add">{Object.keys(ownWords(paper)).map(k => <button key={k} type="button" className="chip-lite" onMouseDown={e => e.preventDefault()} onClick={() => text.current?.insert(`{${k}}`)} data-testid={`td-insert-${k}`}>{k}</button>)}</div><p className="small muted">{tx('The document’s own value takes its place when it prints.')}</p></fieldset></>}
    {!plain && <Seg label="Alignment" id="td-align" value={block.align ?? 'left'} list={[['left', 'Left'], ['center', 'Centre'], ['right', 'Right']] as const} onChange={align => edit({ align })} />}
    {kind === 'logo' ? <Range label="Logo height" id="td-logo" value={L.logo} min={6} max={60} unit="mm" onChange={logo => set({ logo }, 'logo')} />
      : kind === 'contactqr' ? <Range label="Size of the code" id="td-size" value={block.size ?? 100} min={80} max={200} step={5} unit="%" onChange={size => edit({ size }, `size:${id}`)} />
      : kind !== 'line' && kind !== 'qr' && <Range label="Text size" id="td-size" value={block.size ?? 100} min={60} max={200} step={5} unit="%" onChange={size => edit({ size }, `size:${id}`)} />}
    {cells > 1 && <Range label="Width of this column" id="td-width" value={cellShare(rows, id)} min={10} max={(11 - cells) * 10} step={1} unit="%" onChange={n => set({ rows: shareCell(rows, id, n) }, `width:${id}`)} />}
    {kind === 'contactqr' && <QrChoice value={L.qr ?? companyPaper(idx.data.company).contact.code} seller={paper.seller} id="td-qr" onChange={qr => set({ qr }, 'contact-qr')} />}
    {!plain && kind !== 'logo' && kind !== 'qr' && kind !== 'contactqr' && <Seg label="Background" id="td-look" value={block.look ?? 'plain'} list={BLOCK_LOOKS} onChange={look => edit({ look })} />}
    {!plain && <fieldset><legend>{tx('Row')}</legend><Tick on={!!at.row.band} label="Band of colour across the page" id="td-band" onChange={band => set({ rows: editRow(rows, id, band) })} /></fieldset>}
    {kind === 'facts' && <><fieldset><legend>{tx('Layout')}</legend><Tick on={!!block.across} label="Side by side across the page" id="td-across" onChange={across => edit({ across })} /></fieldset>
      <Fields block="facts" order="facts" off={L.off} L={L} set={set} list={paper.facts.map(f => ({ key: f.label, label: f.label }))} /></>}
    {kind === 'company' && <Fields block="company" order="company" off={L.off} L={L} set={set} list={COMPANY_FIELDS.filter(([key]) => !ownPart(rows, key)).map(([key, label]) => ({ key, label }))} />}
    {kind === 'party' && <><Words label="Heading" k="party:label" std={paper.party.label[0]} L={L} set={set} /><Tick on={!L.off.includes('party:label')} label="Show the heading" id="td-on-party:label" onChange={v => set({ off: flip(L.off, 'party:label', v) })} />
      <Fields block="party" order="party" off={L.off} L={L} set={set} list={partyList(paper).map(f => ({ key: f.key, label: f.label }))} /></>}
    {(kind === 'totals' || kind === 'signature') && <fieldset><legend>{tx('Your own words')}</legend>{(kind === 'totals' ? paper.totals : paper.signatures ?? []).map(x => <Words key={x.label} label={x.label} k={`${kind}:${x.label}`} std={x.label} L={L} set={set} />)}</fieldset>}
  </div>
}

function ColumnsTab({ paper, L, set }: { paper: Paper; L: PaperLayout; set: Set }) {
  const { idx } = useApp()
  const cols = arrange(paper.cols, L.order.cols, c => c.key)
  const move = (i: number, d: number) => { const k = cols.map(c => c.key);[k[i], k[i + d]] = [k[i + d], k[i]]; set({ order: { ...L.order, cols: newOrder(k, L.order.cols) } }) }
  const name = (c: { key: string; label: string }) => c.key === 'no' ? tx('Line number') : c.label
  return <>
    {!cols.length ? <p className="small muted">{tx('This document has no table. Choose another document above.')}</p> : <fieldset><legend>{tx('Columns of the items table')}</legend><div className="td-field td-col td-col-head"><span /><span>{tx('Name on paper')}</span><span>{tx('Width, mm')}</span></div>{cols.map((c, i) => { const may = mayHide(paper.kind, c), on = !may || !L.offCols.includes(c.key)
      return <div key={c.key} className={on ? 'td-field td-col' : 'td-field td-col off'}><input type="checkbox" checked={on} disabled={!may} aria-label={tf('Show {name}', { name: name(c) })} onChange={e => set({ offCols: flip(L.offCols, c.key, e.target.checked) })} data-testid={`td-col-${c.key}`} />
        <input type="text" maxLength={80} value={L.labels[`col:${c.key}`] ?? ''} placeholder={name(c)} aria-label={tf('Your own words for {name}', { name: name(c) })} onChange={e => set({ labels: { ...L.labels, [`col:${c.key}`]: e.target.value } }, `label:col:${c.key}`)} data-testid={`td-label-col:${c.key}`} />
        <WidthBox off={!on} value={L.widths[c.key]} label={tf('Width of {name}', { name: name(c) })} id={`td-col-width-${c.key}`} onChange={w => { const { [c.key]: _, ...rest } = L.widths; set({ widths: w ? { ...rest, [c.key]: w } : rest }, `colw:${c.key}`) }} />
        <button type="button" className="icon-btn" disabled={!i} aria-label={tf('Move {name} up', { name: name(c) })} onClick={() => move(i, -1)} data-testid={`td-col-up-${c.key}`}><ArrowUp size={15} /></button>
        <button type="button" className="icon-btn" disabled={i === cols.length - 1} aria-label={tf('Move {name} down', { name: name(c) })} onClick={() => move(i, 1)} data-testid={`td-col-down-${c.key}`}><ArrowDown size={15} /></button></div> })}
      <p className="small muted">{tx('The order here is the order on paper, from the left. A blank width takes the room it needs. A tax invoice keeps the columns the law asks for.')}</p></fieldset>}
    {!!paper.details?.length && <fieldset><legend>{tx('Under each item')}</legend>{paper.details.map(c => <Tick key={c.key} on={!L.offCols.includes(c.key)} label={c.label} id={`td-col-${c.key}`} onChange={on => set({ offCols: flip(L.offCols, c.key, on) })} />)}</fieldset>}
    {paper.rows.some(r => r.pic) && <fieldset><legend>{tx('Pictures')}</legend><Tick on={picturesOn({ ...companyPaper(idx.data.company), layout: L }, paper.kind)} label="Item pictures" id="td-pictures" onChange={pictures => set({ pictures })} /><p className="small muted">{tx('In a part of their own above the signatures. An item without a picture is left out.')}</p></fieldset>}
    <Seg label="Look of the table" id="td-table" value={L.table} list={TABLE_LOOKS} onChange={table => set({ table })} />
  </>
}
/** A width as it is typed; the page follows once it makes sense (5 to 150 mm). */
function WidthBox({ value, off, label, id, onChange }: { value?: number; off: boolean; label: string; id: string; onChange: (w?: number) => void }) {
  const [v, setV] = useState(value ? String(value) : '')
  useEffect(() => { setV(x => (Number(x) || undefined) === value || x !== '' && !(Number(x) >= 5 && Number(x) <= 150) && value === undefined ? x : value ? String(value) : '') }, [value])
  return <input type="number" min={5} max={150} disabled={off} value={v} placeholder={tx('Auto')} aria-label={label} onChange={e => { const x = e.target.value, n = Number(x); setV(x); onChange(x !== '' && n >= 5 && n <= 150 ? n : undefined) }} data-testid={id} />
}

function PageTab({ t, change, set }: { t: PaperTemplate; change: (p: Partial<PaperTemplate>, mark?: string) => void; set: Set }) {
  const L = t.layout
  return <>
    <Field label="Font" help={false}><select value={L.font} onChange={e => set({ font: e.target.value as PaperLayout['font'] })} data-testid="td-font">{TEMPLATE_FONTS.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}</select></Field>
    <Range label="Text size" id="td-page-size" value={L.size} min={80} max={130} step={5} unit="%" onChange={size => set({ size }, 'page-size')} />
    <fieldset><legend>{tx('Colour')}</legend><div className="doc-colours">{PAPER_COLOURS.map(x => <button key={x} type="button" style={{ background: x }} aria-label={x} aria-pressed={t.accent === x} onClick={() => change({ accent: x })} data-testid={`td-colour-${x.slice(1)}`} />)}
      <input type="color" aria-label={tx('Your own colour')} value={t.accent} onChange={e => change({ accent: e.target.value }, 'accent')} data-testid="td-colour" /></div></fieldset>
    <fieldset><legend>{tx('Show')}</legend><Tick on={t.arabic} label="Arabic beside English" id="td-arabic" onChange={arabic => change({ arabic })} /></fieldset>
    <Range label="Logo height" id="td-page-logo" value={L.logo} min={6} max={60} unit="mm" onChange={logo => set({ logo }, 'logo')} />
    <Range label="Side margins" id="td-margin" value={L.margin} min={6} max={30} unit="mm" onChange={margin => set({ margin }, 'margin')} />
    <Range label="Blank space at the top" id="td-top" value={L.top} min={0} max={90} unit="mm" onChange={top => set({ top }, 'top')} />
    <p className="small muted">{tx('Leave blank space at the top when you print on paper that already has your heading.')}</p>
  </>
}
