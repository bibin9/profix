/* Reports › My dashboards: each user builds their own dashboards from widgets, or starts from a template.
   One screen: the dashboard, a side panel to add or change a widget (with a live preview), and small popups for a
   new dashboard and for deleting one. Widgets can be moved, resized and recoloured; everything works by keyboard.
   Figures come from dash/engine.ts; nothing is invented, and a widget the role may not see says so. */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ArrowDown, ArrowUp, BarChart3, Check, Hash, LayoutDashboard, List, Lock, Pencil, PieChart as PieIcon, Plus, Trash2, TrendingUp, X } from 'lucide-react'
import { useApp } from '../../lib/store'
import { ls } from '../../lib/tenants'
import { t } from '../../lib/i18n'
import { cx, fmtQty, today } from '../../lib/util'
import { chartAnim } from '../../lib/motion'
import { Btn, Modal, PageHeader } from '../../components/ui'
import { money, moneyShort, pct } from '../mis/fmt'
import { RxSpark } from '../rx/ReportViz'
import { RxEmpty } from '../rx/RxEmpty'
import { SLICES, WIDGET_THEMES, widgetTheme } from '../rx/palette'
import {
  DASH_KEY, DIMS, MEASURES, PERIODS, TEMPLATES, VIZ, compute, defaultTitle, dimsFor, fromTemplate, measureById, move, normalise, parseStore, periodOf, vizFor,
  type Access, type Cache, type DashCtx, type DashStore, type Dashboard, type MeasureDef, type Result, type SizeId, type VizId, type Widget,
} from './engine'

const VIZ_ICON: Record<VizId, typeof Hash> = { kpi: Hash, trend: TrendingUp, bar: BarChart3, donut: PieIcon, table: List }
const axisNum = (v: number) => { const a = Math.abs(v), sg = v < 0 ? '−' : ''; return a >= 1e6 ? `${sg}${+(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${sg}${+(a / 1e3).toFixed(a >= 1e4 ? 0 : 1)}K` : `${sg}${Math.round(a * 100) / 100}` }
const short = (s: string, n = 20) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const fmtShort = (m: MeasureDef, v: number | null) => v == null ? t('Not available') : m.kind === 'aed' ? moneyShort(v) : m.kind === 'pct' ? pct(v) : m.id === 'qty' ? fmtQty(v) : v.toLocaleString('en-GB')
const fmtFull = (m: MeasureDef, v: number | null) => v == null ? '' : m.kind === 'aed' ? money(v) : m.kind === 'pct' ? pct(v, 2) : v.toLocaleString('en-GB')

function useBoards(userId: string, allowedTemplate: () => Dashboard) {
  const k = `${DASH_KEY}.${userId}`
  const [st, setSt] = useState<DashStore>(() => parseStore(ls.get(k)) ?? (() => { const b = allowedTemplate(); return { boards: [b], active: b.id } })())
  useEffect(() => { ls.set(k, JSON.stringify(st)) }, [k, st])
  return [st, setSt] as const
}

export function MyDashboards() {
  const { idx, user, can, available, prefs, branchesAllowed } = useApp()
  const access = (a: Access) => a === 'finance' ? available('finance') && can('finance', 'view') : a === 'inventory' ? available('inventory') && can('inventory', 'view') : (available('sales') && can('sales', 'view')) || (available('finance') && can('finance', 'view'))
  const okMeasure = (m: MeasureDef) => access(m.access)
  const templates = TEMPLATES.filter(x => access(x.access))
  /** Whether this role may see any widget at all: no figure, no Add widget button. */
  const anyMeasure = MEASURES.some(okMeasure)
  const [st, setSt] = useBoards(user.id, () => templates[0] ? fromTemplate(templates[0], t('My dashboard')) : { id: 'blank', name: t('My dashboard'), widgets: [] })
  const board = st.boards.find(b => b.id === st.active) ?? st.boards[0]
  const [editing, setEditing] = useState(false)
  const [panel, setPanel] = useState<Widget | null>(null)
  const [panelNew, setPanelNew] = useState(false)
  const [creating, setCreating] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const lastFocus = useRef<string | null>(null)

  const ctx: DashCtx = useMemo(() => ({ idx, today: today(), branch: prefs.branch, branches: branchesAllowed }), [idx, prefs.branch, branchesAllowed])
  const cache = useMemo<Cache>(() => ({}), [idx]) // eslint-disable-line react-hooks/exhaustive-deps
  const setBoard = (fn: (b: Dashboard) => Dashboard) => setSt(s => ({ ...s, boards: s.boards.map(b => b.id === board.id ? fn(b) : b) }))
  const setWidgets = (fn: (w: Widget[]) => Widget[]) => setBoard(b => ({ ...b, widgets: fn(b.widgets) }))
  const focusLater = (id: string) => { lastFocus.current = id; setTimeout(() => document.querySelector<HTMLElement>(`[data-wfocus="${id}"]`)?.focus(), 30) }

  const openAdd = () => {
    const m = MEASURES.find(okMeasure) ?? MEASURES[0]
    setPanelNew(true); setPanel(normalise({ id: `w${Date.now().toString(36)}`, viz: 'kpi', measure: m.id, period: 'ytd', size: 's', theme: 'auto' }))
  }
  const savePanel = () => {
    if (!panel) return
    const w = normalise(panel)
    setWidgets(ws => panelNew ? [...ws, w] : ws.map(x => x.id === w.id ? w : x))
    setPanel(null); focusLater(`${w.id}-title`)
  }
  const newBoard = (name: string, tpl: string) => {
    const tp = templates.find(x => x.id === tpl)
    const b: Dashboard = tp ? fromTemplate(tp, name) : { id: `d${Date.now().toString(36)}`, name, widgets: [] }
    setSt(s => ({ boards: [...s.boards, b], active: b.id })); setCreating(false); setEditing(!tp)
  }
  const removeBoard = () => {
    setSt(s => { const rest = s.boards.filter(b => b.id !== board.id); if (rest.length) return { boards: rest, active: rest[0].id }
      const b: Dashboard = { id: `d${Date.now().toString(36)}`, name: t('My dashboard'), widgets: [] }; return { boards: [b], active: b.id } })
    setDeleting(false); setEditing(false)
  }

  return (
    <div className="report my-dash" data-testid="my-dashboards">
      <PageHeader title="My dashboards"
        subtitle={<span className="muted">{t('Build your own dashboards from widgets, or start from a template. Saved for you, in this browser, for this company.')}</span>}
        actions={<>
          {st.boards.length > 1 && <label className="dash-pick"><span className="sr-only">{t('Dashboard')}</span>
            <select value={board.id} onChange={e => { setSt(s => ({ ...s, active: e.target.value })); setEditing(false) }} data-testid="dash-pick">{st.boards.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
          {!editing && anyMeasure && <Btn icon={<Plus size={16} />} onClick={() => setCreating(true)} data-testid="dash-new">New dashboard</Btn>}
          {!anyMeasure ? null : !editing ? <Btn variant="primary" icon={<Pencil size={16} />} onClick={() => setEditing(true)} data-testid="dash-edit">Edit dashboard</Btn>
            : <Btn variant="primary" icon={<Check size={16} />} onClick={() => setEditing(false)} data-testid="dash-done">Done</Btn>}
        </>} />

      {editing && <div className="toolbar dash-editbar" data-testid="dash-editbar">
        <label className="tf"><span>{t('Dashboard name')}</span><input value={board.name} maxLength={60} onChange={e => setBoard(b => ({ ...b, name: e.target.value }))} data-testid="dash-name" /></label>
        {anyMeasure && <Btn icon={<Plus size={16} />} onClick={openAdd} data-testid="dash-add">Add widget</Btn>}
        <span className="toolbar-spacer" />
        <span className="muted small">{t('Use the arrows to move a widget, S M L to size it, the pencil to change it.')}</span>
        <Btn variant="danger" icon={<Trash2 size={16} />} onClick={() => setDeleting(true)} data-testid="dash-delete">Delete dashboard</Btn>
      </div>}

      {board.widgets.length === 0
        ? <div className="dash-empty card">{anyMeasure ? <RxEmpty kind="board" title="This dashboard has no widgets yet" testid="dash-empty"
            action={<><Btn variant="primary" icon={<Plus size={16} />} onClick={() => { setEditing(true); openAdd() }} data-testid="dash-empty-add">Add widget</Btn>
              {templates.length > 0 && <Btn onClick={() => setCreating(true)}>Start from a template</Btn>}</>}>
            Add figures, trends, bar charts, shares and top lists. Each one reads the books for the period you choose.</RxEmpty>
            : <RxEmpty kind="board" title="No figures for your role yet" testid="dash-none">Dashboard widgets show sales, finance or stock figures. Your role cannot view those modules; an Owner can change this in Settings › Users & Roles.</RxEmpty>}</div>
        : <div className={cx('dash-grid', editing && 'editing')} data-testid="dash-grid">
          {board.widgets.map((w, i) => {
            const m = measureById(w.measure)!
            const allowed = okMeasure(m)
            return <WidgetCard key={w.id} w={w} m={m} allowed={allowed} ctx={ctx} cache={cache} editing={editing}
              first={i === 0} last={i === board.widgets.length - 1}
              onMove={by => { setWidgets(ws => move(ws, i, by)); focusLater(`${w.id}-${by < 0 ? 'up' : 'down'}`) }}
              onSize={s => setWidgets(ws => ws.map(x => x.id === w.id ? { ...x, size: s } : x))}
              onEdit={() => { setPanelNew(false); setPanel(w) }}
              onRemove={() => { const next = board.widgets[i + 1] ?? board.widgets[i - 1]; setWidgets(ws => ws.filter(x => x.id !== w.id)); if (next) focusLater(`${next.id}-title`) }} />
          })}
        </div>}

      {panel && <WidgetPanel w={panel} isNew={panelNew} set={setPanel} onSave={savePanel} onClose={() => setPanel(null)} ok={okMeasure} ctx={ctx} cache={cache} />}
      {creating && <NewBoard templates={templates} onCreate={newBoard} onClose={() => setCreating(false)} count={st.boards.length} />}
      {deleting && <Modal title={t('Delete this dashboard?')} onClose={() => setDeleting(false)}
        actions={<><Btn variant="danger" onClick={removeBoard} data-testid="dash-delete-confirm">Delete</Btn><Btn onClick={() => setDeleting(false)}>Cancel</Btn></>}>
        <p>{t('The dashboard')} <b>{board.name}</b> {t('and its widgets are removed for you. Reports and the books are not changed.')}</p></Modal>}
    </div>
  )
}

/* ---------- one widget ---------- */
function WidgetCard({ w, m, allowed, ctx, cache, editing, first, last, onMove, onSize, onEdit, onRemove, preview }: {
  w: Widget; m: MeasureDef; allowed: boolean; ctx: DashCtx; cache: Cache; editing?: boolean; first?: boolean; last?: boolean
  onMove?: (by: -1 | 1) => void; onSize?: (s: SizeId) => void; onEdit?: () => void; onRemove?: () => void; preview?: boolean
}) {
  const r = useMemo<Result | null>(() => (allowed ? compute(w, ctx, cache) : null), [w, ctx, cache, allowed])
  const th = widgetTheme(w.theme, m.tone)
  const style = { '--w-solid': th.solid, '--w-solid2': th.solid2, '--w-chart': th.chart, '--w-soft': th.soft, '--w-line': th.line } as CSSProperties
  const title = w.title?.trim() || t(defaultTitle(w))
  const per = PERIODS.find(p => p.id === w.period)!
  const Ic = VIZ_ICON[w.viz]
  const tid = preview ? 'dash-preview' : `dw-${w.id}`
  const solid = w.viz === 'kpi' && allowed
  return (
    <section className={cx('dw', `dw-${w.size}`, `dw-${w.viz}`, solid && 'solid', !allowed && 'locked')} style={style} aria-label={title} data-testid={tid}>
      <header className="dw-head">
        <span className="dw-ic" aria-hidden><Ic size={14} /></span>
        <h3 tabIndex={-1} data-wfocus={`${w.id}-title`}>{title}</h3>
        <span className="dw-per">{m.flow ? t(per.label) : t('Today')}</span>
      </header>
      {!allowed ? <p className="dw-lock"><Lock size={14} aria-hidden /> {t(m.access === 'finance' ? 'Needs view access to Finance.' : m.access === 'inventory' ? 'Needs view access to Inventory.' : 'Needs view access to Sales.')}</p>
        : r && <WidgetBody w={w} m={m} r={r} />}
      {editing && <div className="dw-tools" role="group" aria-label={`${t('Arrange')} ${title}`}>
        {!first && <button type="button" onClick={() => onMove?.(-1)} aria-label={`${t('Move earlier')}: ${title}`} data-wfocus={`${w.id}-up`} data-testid={`${tid}-up`}><ArrowUp size={14} aria-hidden /></button>}
        {!last && <button type="button" onClick={() => onMove?.(1)} aria-label={`${t('Move later')}: ${title}`} data-wfocus={`${w.id}-down`} data-testid={`${tid}-down`}><ArrowDown size={14} aria-hidden /></button>}
        <span className="dw-sizes" role="group" aria-label={t('Size')}>{(['s', 'm', 'l'] as SizeId[]).map(s =>
          <button key={s} type="button" aria-pressed={w.size === s} onClick={() => onSize?.(s)} aria-label={`${t(s === 's' ? 'Small' : s === 'm' ? 'Medium' : 'Large')}: ${title}`} data-testid={`${tid}-size-${s}`}>{s.toUpperCase()}</button>)}</span>
        <button type="button" onClick={onEdit} aria-label={`${t('Change')}: ${title}`} data-testid={`${tid}-edit`}><Pencil size={14} aria-hidden /></button>
        <button type="button" className="danger" onClick={onRemove} aria-label={`${t('Remove')}: ${title}`} data-testid={`${tid}-remove`}><Trash2 size={14} aria-hidden /></button>
      </div>}
    </section>
  )
}

function WidgetBody({ w, m, r }: { w: Widget; m: MeasureDef; r: Result }) {
  const gid = `g${w.id.replace(/[^a-zA-Z0-9]/g, '')}`
  if (r.kind === 'value') {
    let delta = null
    if (r.value != null && r.prev != null) {
      const d = m.kind === 'pct' ? (r.value - r.prev) * 100 : Math.abs(r.prev) > 0.005 ? (r.value - r.prev) / Math.abs(r.prev) : null
      const dir = r.value > r.prev + 1e-9 ? 'up' : r.value < r.prev - 1e-9 ? 'down' : 'flat'
      const good = m.fav === 'none' || dir === 'flat' ? 'neutral' : dir === m.fav ? 'good' : 'bad'
      const txt = d == null ? t('new') : m.kind === 'pct' ? `${d > 0 ? '+' : d < 0 ? '−' : '±'}${Math.abs(d).toFixed(1)} pp` : `${d > 0 ? '+' : d < 0 ? '−' : '±'}${Math.abs(d * 100).toFixed(1)}%`
      delta = <span className={cx('dw-delta', good)} title={`${t('Previous period')}: ${fmtFull(m, r.prev)}`}><span aria-hidden>{dir === 'up' ? '▲' : dir === 'down' ? '▼' : '■'}</span> {txt} <span className="was">{t('vs previous period')}</span></span>
    }
    return (
      <div className="dw-kpi">
        <div className="dw-value" title={fmtFull(m, r.value)} data-testid="dw-value">{fmtShort(m, r.value)}</div>
        {r.value == null && r.missing && <div className="dw-note">{t(r.missing)}</div>}
        <div className="dw-kpi-foot">{delta}{r.spark.length > 1 && r.spark.some(x => x !== 0) && <RxSpark values={r.spark} color="#ffffff" w={84} h={28} />}</div>
      </div>
    )
  }
  if (!r.data.length) return <RxEmpty kind="chart" title={r.missing ?? 'Nothing to show for this period'}>{t('Try a longer period, or another branch.')}</RxEmpty>
  const label = `${t(m.label)}: ${r.data.slice(0, 6).map(d => `${d.name} ${fmtShort(m, d.value)}`).join(', ')}`
  const tip = (v: unknown) => [fmtFull(m, Number(v)), t(m.label)] as [string, string]
  if (w.viz === 'trend') return (
    <div className="dw-plot" role="img" aria-label={label}>
      <ResponsiveContainer width="100%" height={w.size === 's' ? 150 : 210}>
        <AreaChart data={r.data} margin={{ top: 8, right: 10, left: 0, bottom: 0 }}>
          <defs><linearGradient id={gid} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--w-chart)" stopOpacity={0.45} /><stop offset="1" stopColor="var(--w-chart)" stopOpacity={0.04} /></linearGradient></defs>
          <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.15} />
          <XAxis dataKey="name" tick={{ fontSize: 11, fill: 'currentColor' }} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={10} />
          <YAxis tick={{ fontSize: 11, fill: 'currentColor' }} tickFormatter={m.kind === 'pct' ? (v: number) => `${Math.round(v * 100)}%` : axisNum} width={44} tickLine={false} axisLine={false} />
          <Tooltip formatter={tip} />
          <Area type="monotone" dataKey="value" stroke="var(--w-chart)" strokeWidth={2.5} fill={`url(#${gid})`} dot={r.data.length <= 14 ? { r: 3, fill: 'var(--w-chart)' } : false} isAnimationActive={chartAnim()} />
        </AreaChart>
      </ResponsiveContainer>
    </div>)
  if (w.viz === 'bar') return (
    <div className="dw-plot" role="img" aria-label={label}>
      <ResponsiveContainer width="100%" height={Math.max(140, r.data.length * 26 + 16)}>
        <BarChart data={r.data} layout="vertical" margin={{ top: 0, right: 12, left: 0, bottom: 0 }}>
          <defs><linearGradient id={gid} x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="var(--w-chart)" stopOpacity={0.6} /><stop offset="1" stopColor="var(--w-chart)" stopOpacity={1} /></linearGradient></defs>
          <XAxis type="number" hide domain={[(d: number) => Math.min(0, d), 'dataMax']} />
          <YAxis type="category" dataKey="name" width={w.size === 's' ? 90 : 130} tick={{ fontSize: 11, fill: 'currentColor' }} tickFormatter={s => short(String(s), w.size === 's' ? 13 : 20)} tickLine={false} axisLine={false} />
          <Tooltip formatter={tip} cursor={{ fillOpacity: 0.08 }} />
          <Bar dataKey="value" radius={[0, 6, 6, 0]} maxBarSize={18} isAnimationActive={chartAnim()}>{r.data.map(d => <Cell key={d.name} fill={d.value < 0 ? '#B42318' : `url(#${gid})`} />)}</Bar>
        </BarChart>
      </ResponsiveContainer>
      {r.more > 0 && <p className="dw-more">{r.more} {t('more not shown')}</p>}
    </div>)
  if (w.viz === 'donut') {
    const pos = r.data.filter(d => d.value > 0); const tot = pos.reduce((s, d) => s + d.value, 0) || 1
    const pal = [widgetTheme(w.theme, m.tone).chart, ...SLICES.filter(c => c.toLowerCase() !== widgetTheme(w.theme, m.tone).chart.toLowerCase())]
    return (
      <div className="dw-donut">
        <div role="img" aria-label={label}><PieChart width={150} height={150}><Pie data={pos} dataKey="value" nameKey="name" innerRadius={44} outerRadius={70} paddingAngle={2} stroke="none" isAnimationActive={chartAnim()}>
          {pos.map((d, i) => <Cell key={d.name} fill={pal[i % pal.length]} />)}</Pie><Tooltip formatter={tip} /></PieChart></div>
        <ul className="rx-legend">{pos.map((d, i) => <li key={d.name}><span className="sw" style={{ background: pal[i % pal.length] }} aria-hidden /><span className="nm" title={d.name}>{d.name}</span><b>{Math.round((d.value / tot) * 100)}%</b></li>)}</ul>
      </div>)
  }
  const max = Math.max(...r.data.map(d => Math.abs(d.value)), 1e-9)
  return (
    <table className="dw-table"><caption className="sr-only">{t(m.label)}</caption>
      <thead><tr><th scope="col">#</th><th scope="col">{t(DIMS.find(d => d.id === w.dim)?.label ?? '')}</th><th scope="col" className="num">{t(m.label)}</th></tr></thead>
      <tbody>{r.data.map((d, i) => <tr key={d.name}><td className="rank">{i + 1}</td><td className="nm"><span title={d.name}>{d.name}</span><span className="bar" aria-hidden><span style={{ width: `${Math.max(2, (Math.abs(d.value) / max) * 100)}%` }} /></span></td><td className={cx('num', d.value < 0 && 'neg')}>{fmtShort(m, d.value)}</td></tr>)}</tbody>
      {r.more > 0 && <tfoot><tr><td colSpan={3}>{r.more} {t('more not shown')}</td></tr></tfoot>}
    </table>)
}

/* ---------- side panel: add or change a widget, with a live preview ---------- */
function WidgetPanel({ w, isNew, set, onSave, onClose, ok, ctx, cache }: { w: Widget; isNew: boolean; set: (w: Widget) => void; onSave: () => void; onClose: () => void; ok: (m: MeasureDef) => boolean; ctx: DashCtx; cache: Cache }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { box.current?.querySelector<HTMLElement>('select, input')?.focus() }, [])
  const m = measureById(w.measure)!
  const upd = (p: Partial<Widget>) => set(normalise({ ...w, ...p }))
  const dims = dimsFor(m, w.viz)
  const per = periodOf(w.period, ctx.today)
  return (
    <div className="drawer-wrap" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }}>
      <div className="drawer-backdrop" onClick={onClose} />
      <div className="drawer dash-panel" role="dialog" aria-modal="true" aria-label={t(isNew ? 'Add widget' : 'Change widget')} ref={box} data-testid="dash-panel">
        <div className="dash-panel-head"><h2>{t(isNew ? 'Add widget' : 'Change widget')}</h2><button type="button" className="btn btn-ghost" onClick={onClose} aria-label={t('Close')}><X size={18} aria-hidden /></button></div>
        <div className="dash-panel-body">
          <label className="field"><span className="field-label">{t('What to show')}</span>
            <select value={w.measure} onChange={e => upd({ measure: e.target.value as Widget['measure'] })} data-testid="dp-measure">
              {MEASURES.filter(ok).map(x => <option key={x.id} value={x.id}>{t(x.label)}</option>)}</select>
            <span className="field-hint">{t(m.what)}</span></label>
          <fieldset className="dp-viz"><legend className="field-label">{t('Shown as')}</legend>
            {VIZ.filter(v => vizFor(m).includes(v.id)).map(v => { const Ic = VIZ_ICON[v.id]; return (
              <label key={v.id} className={cx('dp-choice', w.viz === v.id && 'on')} title={t(v.what)}><input type="radio" name="dp-viz" checked={w.viz === v.id} onChange={() => upd({ viz: v.id, size: v.id === 'kpi' ? 's' : w.size === 's' ? 'm' : w.size })} data-testid={`dp-viz-${v.id}`} /><Ic size={15} aria-hidden /> {t(v.label)}</label>) })}
          </fieldset>
          {dims.length > 1 && <label className="field"><span className="field-label">{t('Break down by')}</span>
            <select value={w.dim} onChange={e => upd({ dim: e.target.value as Widget['dim'] })} data-testid="dp-dim">{dims.map(d => <option key={d} value={d}>{t(DIMS.find(x => x.id === d)!.label)}</option>)}</select></label>}
          {m.flow ? <label className="field"><span className="field-label">{t('Period')}</span>
            <select value={w.period} onChange={e => upd({ period: e.target.value as Widget['period'] })} data-testid="dp-period">{PERIODS.map(p => <option key={p.id} value={p.id}>{t(p.label)}</option>)}</select>
            <span className="field-hint">{per.from} – {per.to}{w.viz === 'kpi' ? ` · ${t('compared with the period before')}` : ''}</span></label>
            : <p className="field-hint">{t('A balance: shown as it stands today.')}</p>}
          {(w.viz === 'bar' || w.viz === 'table') && <label className="field"><span className="field-label">{t('How many')}</span>
            <select value={w.top} onChange={e => upd({ top: Number(e.target.value) })} data-testid="dp-top">{[5, 8, 10, 15, 20].map(n => <option key={n} value={n}>{n}</option>)}</select></label>}
          <fieldset className="dp-sizes"><legend className="field-label">{t('Size')}</legend>
            {(['s', 'm', 'l'] as SizeId[]).map(s => <label key={s} className={cx('dp-choice', w.size === s && 'on')}><input type="radio" name="dp-size" checked={w.size === s} onChange={() => upd({ size: s })} data-testid={`dp-size-${s}`} /> {t(s === 's' ? 'Small' : s === 'm' ? 'Medium' : 'Full width')}</label>)}
          </fieldset>
          <fieldset className="dp-themes"><legend className="field-label">{t('Colour')}</legend>
            {WIDGET_THEMES.map(x => { const c = widgetTheme(x.id, m.tone); return (
              <label key={x.id} className={cx('dp-swatch', w.theme === x.id && 'on')} title={t(x.name)}><input type="radio" name="dp-theme" checked={w.theme === x.id} onChange={() => upd({ theme: x.id })} data-testid={`dp-theme-${x.id}`} />
                <span className="sw" style={{ background: `linear-gradient(135deg, ${c.solid}, ${c.solid2})` }} aria-hidden />{t(x.name)}</label>) })}
            <span className="field-hint">{t('Metric colour keeps the same colour as the reports: sales blue, gross profit teal, cost violet.')}</span>
          </fieldset>
          <label className="field"><span className="field-label">{t('Title (optional)')}</span><input value={w.title ?? ''} maxLength={60} placeholder={t(defaultTitle(w))} onChange={e => set({ ...w, title: e.target.value })} data-testid="dp-title" /></label>
          <div className="dp-preview"><span className="field-label">{t('Preview')}</span>
            <div className="dash-grid preview"><WidgetCard w={{ ...w, size: 'l' }} m={m} allowed ctx={ctx} cache={cache} preview /></div></div>
        </div>
        <div className="dash-panel-foot"><Btn variant="primary" onClick={onSave} data-testid="dp-save">{isNew ? 'Add to dashboard' : 'Save'}</Btn><Btn onClick={onClose}>Cancel</Btn></div>
      </div>
    </div>
  )
}

/* ---------- new dashboard popup ---------- */
function NewBoard({ templates, onCreate, onClose, count }: { templates: typeof TEMPLATES; onCreate: (name: string, tpl: string) => void; onClose: () => void; count: number }) {
  const [tpl, setTpl] = useState(templates[0]?.id ?? 'blank')
  const [name, setName] = useState(`${t('Dashboard')} ${count + 1}`)
  return (
    <Modal title={t('New dashboard')} onClose={onClose} actions={<><Btn variant="primary" disabled={!name.trim()} onClick={() => onCreate(name.trim(), tpl)} data-testid="dn-create">Create</Btn><Btn onClick={onClose}>Cancel</Btn></>}>
      <label className="field"><span className="field-label">{t('Name')}</span><input value={name} maxLength={60} onChange={e => setName(e.target.value)} data-testid="dn-name" /></label>
      <fieldset className="dn-tpls"><legend className="field-label">{t('Start from')}</legend>
        {templates.map(x => <label key={x.id} className={cx('dn-tpl', tpl === x.id && 'on')}><input type="radio" name="dn-tpl" checked={tpl === x.id} onChange={() => setTpl(x.id)} data-testid={`dn-tpl-${x.id}`} /><span><b>{t(x.name)}</b><span className="small muted">{t(x.what)}</span></span></label>)}
        <label className={cx('dn-tpl', tpl === 'blank' && 'on')}><input type="radio" name="dn-tpl" checked={tpl === 'blank'} onChange={() => setTpl('blank')} data-testid="dn-tpl-blank" /><span><b><LayoutDashboard size={14} aria-hidden /> {t('Blank dashboard')}</b><span className="small muted">{t('Add your own widgets one by one.')}</span></span></label>
      </fieldset>
    </Modal>
  )
}
export default MyDashboards
