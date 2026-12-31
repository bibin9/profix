/* Reports › My dashboards: each user builds their own dashboards from widgets, or starts from a template.
   One screen: the dashboard, a side panel to add or change a widget (with a live preview), and small popups for a
   new dashboard and for deleting one. Widgets can be moved, resized and recoloured; everything works by keyboard.
   Figures come from dash/engine.ts; nothing is invented, and a widget the role may not see says so. */
import { AgeBucketPicker } from '../../components/AgeBucketPicker'
import { useAgeBounds } from '../../lib/ageBuckets'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { FieldLabel } from '../../components/FieldHelp'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ArrowDown, ArrowUp, BarChart3, Check, CircleDot, ExternalLink, Filter, Hash, LayoutDashboard, List, Lock, MousePointerClick, Pencil, PieChart as PieIcon, Plus, Table2, Trash2, TrendingUp, X } from 'lucide-react'
import { useApp } from '../../lib/store'
import { saveUserSetting, useUserSettings } from '../../lib/userSettings'
import { ls } from '../../lib/tenants'
import { getLang, t, tf, isRtl } from '../../lib/i18n'
import { cx, fmtQty, today } from '../../lib/util'
import { useSteadyChart } from '../../lib/chartData'
import { Btn, Modal, PageHeader } from '../../components/ui'
import { EditDelete } from '../../components/editDelete'
import { money, moneyShort, pct } from '../mis/fmt'
import { lineH, mostLines, WrapTick } from '../charts/WrapTick'
import { RxSpark } from '../rx/ReportViz'
import { RxEmpty } from '../rx/RxEmpty'
import { WIDGET_THEMES, widgetTheme } from '../rx/palette'
import { RxPie } from '../rx/RxPie'
import { openMisView } from '../mis/catalog'
import { pieSlices } from '../rx/pieSlices'
import { CustomDates } from '../../components/CustomDates'
import { customPeriod, isCustomPeriod } from '../../lib/customPeriod'
import {
  DASH_KEY, DIMS, MEASURES, PERIODS, TEMPLATES, VIZ, compute, defaultTitle, dimsFor, fromTemplate, isPart, measureById, move, normalise, parseStore, periodOf, vizFor,
  type Access, type Cache, type DashCtx, type DashSel, type DashStore, type DimId, type Dashboard, type MeasureDef, type Result, type SizeId, type VizId, type Widget,
} from './engine'

/** The default title in the language on screen: put together from the measure and the breakdown, so each reads in Arabic too. */
function shownTitle(w: Widget): string {
  if (getLang() !== 'ar') return defaultTitle(w)
  const m = t(measureById(w.measure)!.label), d = t(DIMS.find(x => x.id === w.dim)?.label ?? '')
  return w.viz === 'kpi' ? m : w.viz === 'trend' ? tf('{m} by month', { m }) : isPart(w.viz) ? tf('{m} share by {d}', { m, d }) : w.viz === 'table' ? tf('Top {d} by {m}', { d, m }) : tf('{m} by {d}', { m, d })
}

const VIZ_ICON: Record<VizId, typeof Hash> = { kpi: Hash, trend: TrendingUp, bar: BarChart3, donut: CircleDot, pie: PieIcon, table: List }
const axisNum = (v: number) => { const a = Math.abs(v), sg = v < 0 ? '−' : ''; return a >= 1e6 ? `${sg}${+(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${sg}${+(a / 1e3).toFixed(a >= 1e4 ? 0 : 1)}K` : `${sg}${Math.round(a * 100) / 100}` }
const fmtShort = (m: MeasureDef, v: number | null) => v == null ? t('Not available') : m.kind === 'aed' ? moneyShort(v) : m.kind === 'pct' ? pct(v) : m.id === 'qty' ? fmtQty(v) : v.toLocaleString('en-GB')
const fmtFull = (m: MeasureDef, v: number | null) => v == null ? '' : m.kind === 'aed' ? money(v) : m.kind === 'pct' ? pct(v, 2) : v.toLocaleString('en-GB')

function useBoards(userId: string, allowedTemplate: () => Dashboard) {
  const k = `${DASH_KEY}.${userId}`
  // 20 Dec: on the server the dashboards are kept with the person's login too, so they follow them to any device; the
  // browser keeps its copy as before. The server's copy wins when there is one.
  const mine = useUserSettings()
  const [st, setSt] = useState<DashStore>(() => parseStore(mine?.dashboards == null ? null : JSON.stringify(mine.dashboards)) ?? parseStore(ls.get(k)) ?? (() => { const b = allowedTemplate(); return { boards: [b], active: b.id } })())
  const took = useRef(!!mine)
  useEffect(() => {
    // the person's settings arrived after this screen opened: take theirs once
    if (took.current || !mine) return
    took.current = true
    const fromServer = mine.dashboards == null ? null : parseStore(JSON.stringify(mine.dashboards))
    if (fromServer) setSt(fromServer)
  }, [mine])
  useEffect(() => { ls.set(k, JSON.stringify(st)); if (took.current) saveUserSetting('dashboards', st) }, [k, st])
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
  // cross-filter, as on Home: a bar, slice, row or month picked on one widget filters the others; it resets with the board, the branch or editing
  const [selState, setSelState] = useState<{ sel: DashSel | null; key: string }>({ sel: null, key: '' })
  const selKey = `${board.id}|${prefs.branch}|${editing}`
  const sel = selState.key === selKey && !editing ? selState.sel : null
  const pickSel = (x: DashSel) => setSelState({ sel: sel && sel.dim === x.dim && sel.value === x.value ? null : x, key: selKey })
  const clearSel = () => setSelState({ sel: null, key: selKey })

  const ages = useAgeBounds('ar')
  const ctx: DashCtx = useMemo(() => ({ idx, today: today(), branch: prefs.branch, branches: branchesAllowed, ageBounds: ages.bounds }), [idx, prefs.branch, branchesAllowed, ages.key]) // eslint-disable-line react-hooks/exhaustive-deps
  // a picked age that the new day limits no longer have would filter everything away
  const setAges = (key: string) => { ages.set(key); if (sel?.dim === 'age') clearSel() }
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
          {!anyMeasure ? null : editing && <Btn variant="primary" icon={<Check size={16} />} onClick={() => setEditing(false)} data-testid="dash-done">Done</Btn>}
          {anyMeasure && <EditDelete edit={!editing && <Btn variant="primary" icon={<Pencil size={16} />} onClick={() => setEditing(true)} data-testid="dash-edit">Edit dashboard</Btn>}
            remove={editing && <Btn variant="danger" icon={<Trash2 size={16} />} onClick={() => setDeleting(true)} data-testid="dash-delete">Delete dashboard</Btn>} />}
        </>} />

      {editing && <div className="toolbar dash-editbar" data-testid="dash-editbar">
        <label className="tf"><span>{t('Dashboard name')}</span><input value={board.name} maxLength={60} onChange={e => setBoard(b => ({ ...b, name: e.target.value }))} data-testid="dash-name" /></label>
        {anyMeasure && <Btn icon={<Plus size={16} />} onClick={openAdd} data-testid="dash-add">Add widget</Btn>}
        <span className="toolbar-spacer" />
        <span className="muted small">{t('Use the arrows to move a widget, S M L to size it, the pencil to change it.')}</span>
      </div>}

      {board.widgets.length === 0
        ? <div className="dash-empty card">{anyMeasure ? <RxEmpty kind="board" title="This dashboard has no widgets yet" testid="dash-empty"
            action={<><Btn variant="primary" icon={<Plus size={16} />} onClick={() => { setEditing(true); openAdd() }} data-testid="dash-empty-add">Add widget</Btn>
              {templates.length > 0 && <Btn onClick={() => setCreating(true)}>Start from a template</Btn>}</>}>
            Add figures, trends, bar charts, shares and top lists. Each one reads the books for the period you choose.</RxEmpty>
            : <RxEmpty kind="board" title="No figures for your role yet" testid="dash-none">Dashboard widgets show sales, finance or stock figures. Your role cannot view those modules; an Owner can change this in Settings › Users & Roles.</RxEmpty>}</div>
        : <>{!editing && (sel
          ? <div className="dash-sel" role="status" data-testid="dash-selection"><Filter size={14} aria-hidden /> <span>{t('Filtered by')} {t(DIMS.find(d => d.id === sel.dim)?.label ?? sel.dim)}: <b>{sel.label}</b></span>
            <span className="muted small">{t('Pick it again to clear it.')}</span><span className="toolbar-spacer" />
            <button type="button" className="dash-clear" onClick={clearSel} data-testid="dash-clear-selection"><X size={14} aria-hidden /> {t('Clear selection')}</button></div>
          : <p className="dash-hint muted small" data-testid="dash-hint"><MousePointerClick size={14} aria-hidden /> {t('Click a bar, slice, row or month to filter the other widgets. Point at a chart for its figures.')}</p>)}
        <div className={cx('dash-grid', editing && 'editing')} data-testid="dash-grid">
          {board.widgets.map((w, i) => {
            const m = measureById(w.measure)!
            const allowed = okMeasure(m)
            return <WidgetCard key={w.id} w={w} m={m} allowed={allowed} ctx={ctx} cache={cache} editing={editing}
              first={i === 0} last={i === board.widgets.length - 1}
              onMove={by => { setWidgets(ws => move(ws, i, by)); focusLater(`${w.id}-${by < 0 ? 'up' : 'down'}`) }}
              onSize={s => setWidgets(ws => ws.map(x => x.id === w.id ? { ...x, size: s } : x))}
              onEdit={() => { setPanelNew(false); setPanel(w) }}
              onRemove={() => { const next = board.widgets[i + 1] ?? board.widgets[i - 1]; setWidgets(ws => ws.filter(x => x.id !== w.id)); if (next) focusLater(`${next.id}-title`) }}
              sel={sel} onPick={editing ? undefined : pickSel} ages={ages.key} onAges={setAges} />
          })}
        </div></>}

      {panel && <WidgetPanel w={panel} isNew={panelNew} set={setPanel} onSave={savePanel} onClose={() => setPanel(null)} ok={okMeasure} ctx={ctx} cache={cache} ages={ages.key} onAges={setAges} />}
      {creating && <NewBoard templates={templates} onCreate={newBoard} onClose={() => setCreating(false)} count={st.boards.length} />}
      {deleting && <Modal ask title={t('Delete this dashboard?')} onClose={() => setDeleting(false)}
        actions={<><Btn variant="danger" onClick={removeBoard} data-testid="dash-delete-confirm">Delete</Btn><Btn onClick={() => setDeleting(false)}>Cancel</Btn></>}>
        <p>{t('The dashboard')} <b>{board.name}</b> {t('and its widgets are removed for you. Reports and the books are not changed.')}</p></Modal>}
    </div>
  )
}

/* ---------- one widget ---------- */
function WidgetCard({ w, m, allowed, ctx, cache, editing, first, last, onMove, onSize, onEdit, onRemove, preview, sel = null, onPick, ages, onAges }: {
  w: Widget; m: MeasureDef; allowed: boolean; ctx: DashCtx; cache: Cache; editing?: boolean; first?: boolean; last?: boolean
  onMove?: (by: -1 | 1) => void; onSize?: (s: SizeId) => void; onEdit?: () => void; onRemove?: () => void; preview?: boolean
  sel?: DashSel | null; onPick?: (s: DashSel) => void; /** the day limits of a breakdown by age */ ages: string; onAges: (key: string) => void
}) {
  const { navigate } = useApp()
  const r = useMemo<Result | null>(() => (allowed ? compute(w, ctx, cache, sel) : null), [w, ctx, cache, allowed, sel])
  const [asTable, setAsTable] = useState(false)
  // what a click on this widget picks: a month on a trend, the breakdown's group otherwise
  const dimOf: DimId | undefined = w.viz === 'trend' ? 'month' : w.viz === 'kpi' ? undefined : w.dim
  const pick = onPick && dimOf ? (name: string, key?: string) => onPick({ dim: dimOf, value: key ?? name, label: name, from: w.id }) : undefined
  const picked = sel && dimOf && sel.dim === dimOf ? sel.value : null
  const drill = !preview && allowed ? drillOf(w, m, sel, ctx.today, navigate) : null
  const live = !editing && !preview && allowed && r?.kind === 'series' && r.data.length > 0
  const th = widgetTheme(w.theme, m.tone)
  const style = { '--w-solid': th.solid, '--w-solid2': th.solid2, '--w-chart': th.chart, '--w-soft': th.soft, '--w-line': th.line } as CSSProperties
  const title = w.title?.trim() || shownTitle(w)
  const per = PERIODS.find(p => p.id === w.period) ?? periodOf(w.period, ctx.today)
  const Ic = VIZ_ICON[w.viz]
  const tid = preview ? 'dash-preview' : `dw-${w.id}`
  const solid = w.viz === 'kpi' && allowed
  return (
    <section className={cx('dw', `dw-${w.size}`, `dw-${w.viz}`, solid && 'solid', !allowed && 'locked')} style={style} aria-label={title} data-testid={tid}>
      <header className="dw-head">
        <span className="dw-ic" aria-hidden><Ic size={14} /></span>
        <h3 tabIndex={-1} data-wfocus={`${w.id}-title`}>{title}</h3>
        <span className="dw-per">{m.flow ? t(per.label) : t('Today')}</span>
        {!editing && !preview && allowed && (live && w.viz !== 'table' || drill) && <span className="dw-acts">
          {live && w.viz !== 'table' && <button type="button" className="dw-act" aria-pressed={asTable} onClick={() => setAsTable(v => !v)} title={t(asTable ? 'Show the chart' : 'Show as a table')} data-testid={`${tid}-table`}>
            {asTable ? <BarChart3 size={13} aria-hidden /> : <Table2 size={13} aria-hidden />}<span>{t(asTable ? 'Chart' : 'Table')}</span></button>}
          {drill && <button type="button" className="dw-act" onClick={drill.go} title={t(drill.label)} data-testid={`${tid}-open`}><ExternalLink size={13} aria-hidden /><span>{t('Report')}</span></button>}
        </span>}
      </header>
      {sel && r?.applied && r.applied.reason !== 'highlighted' && (r.applied.applied
        ? <p className="dw-filter on" data-testid={`${tid}-filtered`}><Filter size={12} aria-hidden /> {t('Filtered by')} {t(DIMS.find(d => d.id === sel.dim)?.label ?? sel.dim)}: <b>{sel.label}</b></p>
        : <p className="dw-filter off" data-testid={`${tid}-not-filtered`}><Filter size={12} aria-hidden /> {t(r.applied.reason ?? '')} {t('Showing all.')}</p>)}
      {!allowed ? <p className="dw-lock"><Lock size={14} aria-hidden /> {t(m.access === 'finance' ? 'Needs view access to Finance.' : m.access === 'inventory' ? 'Needs view access to Inventory.' : 'Needs view access to Sales.')}</p>
        : r && <>{w.dim === 'age' && r.kind === 'series' && <div className="age-pick"><AgeBucketPicker key={ages} value={ages} onChange={onAges} testid={`${tid}-age-buckets`} /></div>}<WidgetBody w={w} m={m} r={r} pick={pick} picked={picked} asTable={asTable && live} /></>}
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

function WidgetBody({ w, m, r, pick, picked = null, asTable }: { w: Widget; m: MeasureDef; r: Result; pick?: (name: string, key?: string) => void; picked?: string | null; asTable?: boolean }) {
  const gid = `g${w.id.replace(/[^a-zA-Z0-9]/g, '')}`
  // round 6: the draw-in always ends with the chart drawn (hard stop), and starts again only when a figure changes
  const anim = useSteadyChart(r.kind === 'value' ? null : r.data).anim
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
  if (asTable) return <DataList w={w} m={m} r={r} pick={pick} picked={picked} />
  if (w.viz === 'trend') return (
    <div className={cx('dw-plot', pick && 'pickable')} role="img" aria-label={label}>
      <ResponsiveContainer width="100%" height={w.size === 's' ? 150 : 210}>
        <AreaChart data={r.data} margin={{ top: 8, right: 10, left: 0, bottom: 0 }}
          onClick={pick ? (e: { activeIndex?: number | string | null }) => { const d = e?.activeIndex != null ? r.data[Number(e.activeIndex)] : undefined; if (d) pick(d.name, d.key) } : undefined}>
          <defs><linearGradient id={gid} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--w-chart)" stopOpacity={0.45} /><stop offset="1" stopColor="var(--w-chart)" stopOpacity={0.04} /></linearGradient></defs>
          <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.15} />
          <XAxis reversed={isRtl()} dataKey="name" tick={{ fontSize: 11, fill: 'currentColor' }} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={10} />
          <YAxis orientation={isRtl() ? 'right' : 'left'} tick={{ fontSize: 11, fill: 'currentColor' }} tickFormatter={m.kind === 'pct' ? (v: number) => `${Math.round(v * 100)}%` : axisNum} width={44} tickLine={false} axisLine={false} />
          <Tooltip formatter={tip} />
          {picked && r.data.some(d => d.key === picked) && <ReferenceLine x={r.data.find(d => d.key === picked)!.name} stroke="var(--w-chart)" strokeWidth={2} strokeDasharray="4 3" />}
          <Area type="monotone" dataKey="value" stroke="var(--w-chart)" strokeWidth={2.5} fill={`url(#${gid})`} dot={r.data.length <= 14 ? { r: 3, fill: 'var(--w-chart)' } : false} {...anim} />
        </AreaChart>
      </ResponsiveContainer>
    </div>)
  const nameW = w.size === 's' ? 110 : 150
  if (w.viz === 'bar') return (
    <div className={cx('dw-plot', pick && 'pickable')} role="img" aria-label={label}>
      <ResponsiveContainer width="100%" height={Math.max(140, r.data.length * Math.max(26, 6 + lineH() * mostLines(r.data.map(d => d.name), nameW - 6, 11)) + 16)}>
        <BarChart data={r.data} layout="vertical" margin={{ top: 0, right: 12, left: 0, bottom: 0 }}>
          <defs><linearGradient id={gid} x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="var(--w-chart)" stopOpacity={0.6} /><stop offset="1" stopColor="var(--w-chart)" stopOpacity={1} /></linearGradient></defs>
          <XAxis reversed={isRtl()} type="number" hide domain={[(d: number) => Math.min(0, d), 'dataMax']} />
          <YAxis orientation={isRtl() ? 'right' : 'left'} type="category" dataKey="name" width={nameW} interval={0} tick={tk => <WrapTick {...tk} axis="y" px={nameW} fontSize={11} fill="currentColor" />} tickLine={false} axisLine={false} />
          <Tooltip formatter={tip} cursor={{ fillOpacity: 0.08 }} />
          <Bar dataKey="value" radius={[0, 6, 6, 0]} maxBarSize={18} {...anim} cursor={pick ? 'pointer' : undefined}
            onClick={pick ? (d: { name?: string }) => { if (d?.name != null) pick(String(d.name)) } : undefined}>
            {r.data.map(d => <Cell key={d.name} fill={d.value < 0 ? '#B42318' : `url(#${gid})`} fillOpacity={picked && picked !== d.name ? 0.3 : 1} />)}</Bar>
        </BarChart>
      </ResponsiveContainer>
      {r.more > 0 && <p className="dw-more">{r.more} {t('more not shown')}</p>}
    </div>)
  if (w.viz === 'donut' || w.viz === 'pie') {
    if (!pieSlices(r.data).slices.length) return <RxEmpty kind="chart" title="Nothing to split in this period">{t('Try a longer period, or another branch.')}</RxEmpty>
    return <div className="dw-donut"><RxPie data={r.data} variant={w.viz} fmt={v => fmtShort(m, v)} fmtFull={v => fmtFull(m, v)} label={t(m.label)} first={widgetTheme(w.theme, m.tone).chart}
      size={w.size === 's' ? 136 : 160} testid={`dw-${w.id}-pie`} minSlices={1}
      onPick={pick ? name => pick(name) : undefined} picked={picked} /></div>
  }
  return <DataList w={w} m={m} r={r} pick={pick} picked={picked} />
}

/** The table of a breakdown: the Top list widget, and any chart switched to a table. A row picks its group, like a bar. */
function DataList({ w, m, r, pick, picked }: { w: Widget; m: MeasureDef; r: Extract<Result, { kind: 'series' }>; pick?: (name: string, key?: string) => void; picked: string | null }) {
  const rows = w.viz === 'table' || w.viz === 'bar' ? r.data : r.data.slice(0, 20)
  const more = r.more + (r.data.length - rows.length)
  const max = Math.max(...rows.map(d => Math.abs(d.value)), 1e-9)
  const head = w.viz === 'trend' ? (r.data[0]?.key?.length === 7 ? 'Month' : 'Day') : DIMS.find(d => d.id === w.dim)?.label ?? ''
  return (
    <table className={cx('dw-table', pick && 'pickable')}><caption className="sr-only">{t(m.label)}</caption>
      <thead><tr><th scope="col">#</th><th scope="col">{t(head)}</th><th scope="col" className="num">{t(m.label)}</th></tr></thead>
      <tbody>{rows.map((d, i) => { const on = picked != null && picked === (d.key ?? d.name); return <tr key={d.key ?? d.name} className={cx(on && 'picked', picked != null && !on && 'dim')}><td className="rank">{i + 1}</td>
        <td className="nm">{pick ? <button type="button" className="dw-pick" aria-pressed={on} onClick={() => pick(d.name, d.key)} title={d.name}>{d.name}</button> : <span title={d.name}>{d.name}</span>}<span className="bar" aria-hidden><span style={{ width: `${Math.max(2, (Math.abs(d.value) / max) * 100)}%` }} /></span></td>
        <td className={cx('num', d.value < 0 && 'neg')}>{fmtShort(m, d.value)}</td></tr> })}</tbody>
      {more > 0 && <tfoot><tr><td colSpan={3}>{more} {t('more not shown')}</td></tr></tfoot>}
    </table>)
}

/** Where a widget's Report button goes: the Profitability view for its breakdown (with the other widgets' selection), or the stock and receivables reports. */
const MIS_VIEW: Partial<Record<DimId, string>> = { month: 'trend', customer: 'customer', item: 'item', category: 'category', brand: 'brand', branch: 'branch', salesman: 'salesman', channel: 'channel', region: 'region' }
function drillOf(w: Widget, m: MeasureDef, sel: DashSel | null, today: string, navigate: (r: never) => void): { label: string; go: () => void } | null {
  if (m.flow) {
    const view = w.viz === 'kpi' ? 'trend' : w.viz === 'trend' ? 'trend' : MIS_VIEW[w.dim ?? 'customer'] ?? 'trend'
    const per = periodOf(w.period, today)
    const other = sel && sel.from !== w.id ? sel : null
    let p: Record<string, string> = { from: per.from, to: per.to, preset: per.id, compare: 'previous' }
    const where: { field: string; value: string; label: string }[] = []
    if (other?.dim === 'month') { const v = other.value; p = v.length === 7 ? { from: `${v}-01`, to: new Date(Date.UTC(+v.slice(0, 4), +v.slice(5, 7), 0)).toISOString().slice(0, 10), preset: 'custom', compare: 'previous' } : { from: v, to: v, preset: 'custom', compare: 'previous' } }
    else if (other && other.dim === 'item') where.push({ field: 'sku', value: other.value.split(' ')[0], label: other.label })
    else if (other && MIS_VIEW[other.dim] && other.dim !== w.dim) where.push({ field: other.dim, value: other.value, label: other.label })
    return { label: 'Open the report behind this widget', go: () => openMisView(view, { p, where }) }
  }
  const page = m.id === 'ar' || m.id === 'ar-overdue' ? 'receivables-aging' : m.id === 'stock' || m.id === 'low-stock' ? 'stock-valuation' : null
  return page ? { label: 'Open the report behind this widget', go: () => navigate({ module: 'reports', page } as never) } : null
}

/* ---------- side panel: add or change a widget, with a live preview ---------- */
function WidgetPanel({ w, isNew, set, onSave, onClose, ok, ctx, cache, ages, onAges }: { ages: string; onAges: (key: string) => void; w: Widget; isNew: boolean; set: (w: Widget) => void; onSave: () => void; onClose: () => void; ok: (m: MeasureDef) => boolean; ctx: DashCtx; cache: Cache }) {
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
          <label className="field"><FieldLabel text="What to show" id="dashboard-what-to-show" />
            <select value={w.measure} onChange={e => upd({ measure: e.target.value as Widget['measure'] })} data-testid="dp-measure">
              {MEASURES.filter(ok).map(x => <option key={x.id} value={x.id}>{t(x.label)}</option>)}</select>
            <span className="field-hint">{t(m.what)}</span></label>
          <fieldset className="dp-viz"><FieldLabel text="Shown as" id="dashboard-shown-as" as="legend" />
            {VIZ.filter(v => vizFor(m).includes(v.id)).map(v => { const Ic = VIZ_ICON[v.id]; return (
              <label key={v.id} className={cx('dp-choice', w.viz === v.id && 'on')} title={t(v.what)}><input type="radio" name="dp-viz" checked={w.viz === v.id} onChange={() => upd({ viz: v.id, size: v.id === 'kpi' ? 's' : w.size === 's' ? 'm' : w.size })} data-testid={`dp-viz-${v.id}`} /><Ic size={15} aria-hidden /> {t(v.label)}</label>) })}
          </fieldset>
          {dims.length > 1 && <label className="field"><FieldLabel text="Break down by" id="dashboard-break-down-by" />
            <select value={w.dim} onChange={e => upd({ dim: e.target.value as Widget['dim'] })} data-testid="dp-dim">{dims.map(d => <option key={d} value={d}>{t(DIMS.find(x => x.id === d)!.label)}</option>)}</select></label>}
          {m.flow ? <label className="field"><FieldLabel text="Period" id="dashboard-period" />
            <select value={isCustomPeriod(w.period) ? 'custom' : w.period} onChange={e => upd({ period: e.target.value === 'custom' ? customPeriod(per.from, per.to) : e.target.value as Widget['period'] })} data-testid="dp-period">{PERIODS.map(p => <option key={p.id} value={p.id}>{t(p.label)}</option>)}<option value="custom">{t('Custom dates')}</option></select>
            {isCustomPeriod(w.period) && <CustomDates from={per.from} to={per.to} onChange={(a, b) => upd({ period: customPeriod(a, b) })} testid="dp-custom" />}
            <span className="field-hint">{per.from} – {per.to}{w.viz === 'kpi' ? ` · ${t('compared with the period before')}` : ''}</span></label>
            : <p className="field-hint">{t('A balance: shown as it stands today.')}</p>}
          {(w.viz === 'bar' || w.viz === 'table') && <label className="field"><FieldLabel text="How many" id="dashboard-how-many" />
            <select value={w.top} onChange={e => upd({ top: Number(e.target.value) })} data-testid="dp-top">{[5, 8, 10, 15, 20].map(n => <option key={n} value={n}>{n}</option>)}</select></label>}
          <fieldset className="dp-sizes"><FieldLabel text="Size" id="dashboard-size" as="legend" />
            {(['s', 'm', 'l'] as SizeId[]).map(s => <label key={s} className={cx('dp-choice', w.size === s && 'on')}><input type="radio" name="dp-size" checked={w.size === s} onChange={() => upd({ size: s })} data-testid={`dp-size-${s}`} /> {t(s === 's' ? 'Small' : s === 'm' ? 'Medium' : 'Full width')}</label>)}
          </fieldset>
          <fieldset className="dp-themes"><FieldLabel text="Colour" id="dashboard-colour" as="legend" />
            {WIDGET_THEMES.map(x => { const c = widgetTheme(x.id, m.tone); return (
              <label key={x.id} className={cx('dp-swatch', w.theme === x.id && 'on')} title={t(x.name)}><input type="radio" name="dp-theme" checked={w.theme === x.id} onChange={() => upd({ theme: x.id })} data-testid={`dp-theme-${x.id}`} />
                <span className="sw" style={{ background: `linear-gradient(135deg, ${c.solid}, ${c.solid2})` }} aria-hidden />{t(x.name)}</label>) })}
            <span className="field-hint">{t('Metric colour keeps the same colour as the reports: sales blue, gross profit teal, cost violet.')}</span>
          </fieldset>
          <label className="field"><FieldLabel text="Title (optional)" id="dashboard-title" /><input value={w.title ?? ''} maxLength={60} placeholder={shownTitle(w)} onChange={e => set({ ...w, title: e.target.value })} data-testid="dp-title" /></label>
          <div className="dp-preview"><span className="field-label">{t('Preview')}</span>
            <div className="dash-grid preview"><WidgetCard w={{ ...w, size: 'l' }} m={m} allowed ctx={ctx} cache={cache} preview ages={ages} onAges={onAges} /></div></div>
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
    <Modal help="reports:my-dashboards#Make a dashboard" title={t('New dashboard')} onClose={onClose} actions={<><Btn variant="primary" disabled={!name.trim()} onClick={() => onCreate(name.trim(), tpl)} data-testid="dn-create">Create</Btn><Btn onClick={onClose}>Cancel</Btn></>}>
      <label className="field"><FieldLabel text="Name" id="dashboard-name" /><input value={name} maxLength={60} onChange={e => setName(e.target.value)} data-testid="dn-name" /></label>
      <fieldset className="dn-tpls"><FieldLabel text="Start from" id="dashboard-start-from" as="legend" />
        {templates.map(x => <label key={x.id} className={cx('dn-tpl', tpl === x.id && 'on')}><input type="radio" name="dn-tpl" checked={tpl === x.id} onChange={() => setTpl(x.id)} data-testid={`dn-tpl-${x.id}`} /><span><b>{t(x.name)}</b><span className="small muted">{t(x.what)}</span></span></label>)}
        <label className={cx('dn-tpl', tpl === 'blank' && 'on')}><input type="radio" name="dn-tpl" checked={tpl === 'blank'} onChange={() => setTpl('blank')} data-testid="dn-tpl-blank" /><span><b><LayoutDashboard size={14} aria-hidden /> {t('Blank dashboard')}</b><span className="small muted">{t('Add your own widgets one by one.')}</span></span></label>
      </fieldset>
    </Modal>
  )
}
export default MyDashboards
