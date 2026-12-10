/* Customize home (home redesign 10 Dec): a side panel beside the live dashboard. Pick a starter layout, choose and order the
 * headline cards, show, hide, order, size and set up each widget (chart type, breakdown, measure, colour, how many rows).
 * Every control is a button, checkbox or list, so it works fully from the keyboard; dragging on the dashboard is an extra.
 * Nothing is kept until Save; Cancel leaves the saved layout as it was. */
import { useEffect, useRef } from 'react'
import { ArrowDown, ArrowUp, X } from 'lucide-react'
import { t as tr } from '../../lib/i18n'
import { cx } from '../../lib/util'
import { WIDGET_THEMES } from '../rx/palette'
import { KINDS, SIZE_LABEL, STARTERS, VIZ_LABEL, kindDef, moveBy, type HomeLayout, type Size, type Starter, type ThemeId, type WidgetCfg, type WidgetKind } from './layout'

export function CustomizePanel({ layout, setLayout, cards, allowed, configId, setConfigId, onStarter, onClose, onSave, saving, maxKpis }: {
  layout: HomeLayout; setLayout: (l: HomeLayout) => void; cards: { id: string; label: string }[]; allowed: (w: WidgetCfg) => boolean
  configId: string | null; setConfigId: (id: string | null) => void; onStarter: (s: Starter) => void; onClose: () => void; onSave: () => void; saving: boolean; maxKpis: number
}) {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => { ref.current?.querySelector<HTMLElement>('h2')?.focus() }, [])
  useEffect(() => { if (configId) ref.current?.querySelector<HTMLElement>(`[data-cfg="${configId}"]`)?.scrollIntoView({ block: 'nearest' }) }, [configId])
  const set = (patch: Partial<HomeLayout>) => setLayout({ ...layout, ...patch })
  const setW = (id: string, patch: Partial<WidgetCfg>) => set({ widgets: layout.widgets.map(w => (w.id === id ? { ...w, ...patch } : w)) })
  // headline cards: the ones this role has, in the saved order, then the others it may add
  const inLayout = layout.kpis.filter(k => cards.some(c => c.id === k.id))
  const kpiRows = [...inLayout, ...cards.filter(c => !layout.kpis.some(k => k.id === c.id)).map(c => ({ id: c.id, hidden: true }))]
  const shownCount = kpiRows.filter(k => !k.hidden).length
  const setKpis = (rows: typeof kpiRows) => set({ kpis: rows })
  const addable = KINDS.filter(k => !layout.widgets.some(w => w.kind === k.kind) && allowed({ id: k.kind, kind: k.kind, size: k.size, theme: 'auto' }))
  const add = (kind: WidgetKind) => { const d = kindDef(kind)!; set({ widgets: [...layout.widgets, { id: kind, kind, size: d.size, viz: d.viz[0], theme: 'auto', ...(d.dims ? { dim: d.dims[0] } : {}), ...(d.measure ? { measure: 'net' as const } : {}) }] }) }
  return (
    <aside ref={ref} className="hd-panel" role="dialog" aria-modal="false" aria-labelledby="hd-panel-h" data-testid="home-customize-panel" onKeyDown={e => { if (e.key === 'Escape') onClose() }}>
      <header className="hd-panel-head"><h2 id="hd-panel-h" tabIndex={-1}>{tr('Customize home')}</h2>
        <button type="button" className="hw-icon" onClick={onClose} aria-label={tr('Cancel and close')}><X size={16} /></button></header>
      <div className="hd-panel-body">
        <fieldset className="hd-fs"><legend>{tr('Start from a layout')}</legend>
          <p className="muted">{tr('A starting point for your role. Your data permissions still decide what each widget shows.')}</p>
          <div className="hd-starters">{STARTERS.map(s => <button key={s.id} type="button" className={cx('hd-starter', layout.starter === s.id && 'on')} aria-pressed={layout.starter === s.id} onClick={() => onStarter(s.id)} data-testid={`home-starter-${s.id}`}>
            <b>{tr(s.label)}</b><span>{tr(s.what)}</span></button>)}</div>
        </fieldset>

        <fieldset className="hd-fs"><legend>{tr('Headline cards')} <span className="muted">({shownCount} {tr('of at most')} {maxKpis})</span></legend>
          <ul className="hd-rows">{kpiRows.map((k, i) => { const c = cards.find(x => x.id === k.id)!; return (
            <li key={k.id} className="hd-row" data-testid={`home-cfg-kpi-${k.id}`}>
              <label className="hd-check"><input type="checkbox" checked={!k.hidden} disabled={k.hidden && shownCount >= maxKpis} onChange={e => setKpis(kpiRows.map(x => (x.id === k.id ? { ...x, hidden: !e.target.checked } : x)))} /> {tr(c.label)}</label>
              <select value={('theme' in k && k.theme) || 'auto'} onChange={e => setKpis(kpiRows.map(x => (x.id === k.id ? { ...x, theme: e.target.value as ThemeId } : x)))} aria-label={`${tr('Colour')}: ${tr(c.label)}`}>
                {WIDGET_THEMES.map(th => <option key={th.id} value={th.id}>{tr(th.id === 'auto' ? 'Automatic' : th.name)}</option>)}</select>
              <button type="button" className="hw-icon" disabled={i === 0} onClick={() => setKpis(moveBy(kpiRows, i, -1))} aria-label={`${tr('Move earlier')}: ${tr(c.label)}`}><ArrowUp size={14} /></button>
              <button type="button" className="hw-icon" disabled={i === kpiRows.length - 1} onClick={() => setKpis(moveBy(kpiRows, i, 1))} aria-label={`${tr('Move later')}: ${tr(c.label)}`}><ArrowDown size={14} /></button>
            </li>) })}</ul>
        </fieldset>

        <fieldset className="hd-fs"><legend>{tr('Widgets')}</legend>
          <ul className="hd-rows">{layout.widgets.map((w, i) => {
            const d = kindDef(w.kind)!, ok = allowed(w)
            return (
              <li key={w.id} className={cx('hd-wrow', configId === w.id && 'open', !ok && 'denied')} data-cfg={w.id} data-testid={`home-cfg-w-${w.id}`}>
                <div className="hd-row">
                  <label className="hd-check"><input type="checkbox" checked={!w.hidden && ok} disabled={!ok} onChange={e => setW(w.id, { hidden: !e.target.checked })} data-testid={`home-cfg-w-${w.id}-show`} /> {tr(d.title)}{w.dim ? ` · ${tr(w.dim === 'category' ? 'by category' : 'by warehouse')}` : ''}</label>
                  {!ok && <span className="muted hd-denied">{tr('Your role cannot see these figures')}</span>}
                  <button type="button" className="hw-icon" disabled={i === 0} onClick={() => set({ widgets: moveBy(layout.widgets, i, -1) })} aria-label={`${tr('Move earlier')}: ${tr(d.title)}`}><ArrowUp size={14} /></button>
                  <button type="button" className="hw-icon" disabled={i === layout.widgets.length - 1} onClick={() => set({ widgets: moveBy(layout.widgets, i, 1) })} aria-label={`${tr('Move later')}: ${tr(d.title)}`}><ArrowDown size={14} /></button>
                  <button type="button" className="hd-more" aria-expanded={configId === w.id} onClick={() => setConfigId(configId === w.id ? null : w.id)} data-testid={`home-cfg-w-${w.id}-open`}>{tr(configId === w.id ? 'Done' : 'Set up')}</button>
                </div>
                {configId === w.id && <div className="hd-wcfg">
                  <p className="muted">{tr(d.what)}</p>
                  <label>{tr('Chart')}<select value={w.viz} onChange={e => setW(w.id, { viz: e.target.value as WidgetCfg['viz'] })} data-testid={`home-cfg-w-${w.id}-viz`}>{d.viz.map(v => <option key={v} value={v}>{tr(VIZ_LABEL[v])}</option>)}</select></label>
                  <label>{tr('Size')}<select value={w.size} onChange={e => setW(w.id, { size: e.target.value as Size })} data-testid={`home-cfg-w-${w.id}-size`}>{(['s', 'm', 'l', 'xl'] as Size[]).map(s => <option key={s} value={s}>{tr(SIZE_LABEL[s])}</option>)}</select></label>
                  {d.measure && <label>{tr('Measure')}<select value={w.measure ?? 'net'} onChange={e => setW(w.id, { measure: e.target.value as 'net' | 'gp' })} data-testid={`home-cfg-w-${w.id}-measure`}><option value="net">{tr('Net sales')}</option><option value="gp">{tr('Gross profit')}</option></select></label>}
                  {d.dims && <label>{tr('Group by')}<select value={w.dim} onChange={e => setW(w.id, { dim: e.target.value })}>{d.dims.map(x => <option key={x} value={x}>{tr(x === 'category' ? 'Category' : 'Warehouse')}</option>)}</select></label>}
                  {(d.measure || d.dims) && <label>{tr('Rows shown')}<select value={w.top ?? (w.viz === 'donut' ? 6 : 8)} onChange={e => setW(w.id, { top: Number(e.target.value) })}>{[3, 5, 6, 8, 10, 12].map(n => <option key={n} value={n}>{n}</option>)}</select></label>}
                  <label>{tr('Colour')}<select value={w.theme} onChange={e => setW(w.id, { theme: e.target.value as ThemeId })} data-testid={`home-cfg-w-${w.id}-theme`}>{WIDGET_THEMES.map(th => <option key={th.id} value={th.id}>{tr(th.id === 'auto' ? 'Metric colour' : th.name)}</option>)}</select></label>
                </div>}
              </li>)
          })}</ul>
          {addable.length > 0 && <div className="hd-add"><span className="muted">{tr('Add a widget')}:</span>{addable.map(k => <button key={k.kind} type="button" className="btn btn-sm" onClick={() => add(k.kind)} data-testid={`home-add-${k.kind}`}>+ {tr(k.title)}</button>)}</div>}
        </fieldset>
      </div>
      <footer className="hd-panel-foot">
        <button type="button" className="btn" onClick={onClose} disabled={saving}>{tr('Cancel')}</button>
        <button type="button" className="btn btn-primary" onClick={onSave} disabled={saving} data-testid="home-panel-save">{tr(saving ? 'Saving…' : 'Save layout')}</button>
      </footer>
    </aside>
  )
}
