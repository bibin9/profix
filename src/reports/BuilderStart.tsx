import { useState } from 'react'
import { t, tf } from '../lib/i18n'
import { FieldLabel } from '../components/FieldHelp'
import { Btn } from '../components/ui'
import { cx } from '../lib/util'
import { moduleById } from '../lib/store'
import { useNothingToExport } from '../lib/exportActions'
import { kindOf, kindsFor, sourceById, type BuilderSpec, type ReportKind, type Source } from './reportBuilder'

/* The report builder's first page (24 Dec): the report's name, the kind of report and what it is about, then on to the steps. */
const KINDS: { id: ReportKind; label: string; what: string }[] = [
  { id: 'list', label: 'List', what: 'One line for each record, with the columns you choose.' },
  { id: 'summary', label: 'Summary', what: 'Totals for each customer, item, branch or other group, with a chart.' },
  { id: 'matrix', label: 'Matrix', what: 'One field down, another across, with totals both ways.' },
  { id: 'month', label: 'Month wise', what: 'One column for each month, to compare them side by side.' },
]
/** A small sketch of what the kind of report looks like. */
function Sketch({ kind }: { kind: ReportKind }) {
  const bar = (x: number, y: number, w: number, o = .28, h = 6) => <rect key={`${x}-${y}`} x={x} y={y} width={w} height={h} rx={2} fill="currentColor" opacity={o} />
  const rows = [22, 34, 46, 58]
  return <svg viewBox="0 0 200 74" preserveAspectRatio="xMidYMid meet" aria-hidden focusable="false">
    <rect x={1} y={1} width={198} height={72} rx={6} fill="none" stroke="currentColor" opacity={.35} />
    {kind === 'list' && <>{[10, 48, 110, 156].map((x, i) => bar(x, 9, [26, 46, 34, 32][i]!, .75))}{rows.flatMap(y => [10, 48, 110, 156].map((x, i) => bar(x, y, [22, 52, 28, 32][i]!)))}</>}
    {kind === 'summary' && <>{bar(10, 9, 40, .75)}{bar(66, 9, 26, .75)}{rows.map((y, i) => bar(10, y, [46, 36, 42, 30][i]!))}{rows.map(y => bar(66, y, 26))}{[38, 26, 46, 18].map((h, i) => <rect key={i} x={112 + i * 20} y={64 - h} width={13} height={h} rx={2} fill="currentColor" opacity={.6} />)}</>}
    {kind === 'matrix' && <>{[62, 96, 130].map(x => bar(x, 9, 24, .75))}{bar(166, 9, 24, .9)}{rows.map((y, i) => bar(10, y, 40, i === 3 ? .9 : .75))}{rows.flatMap((y, i) => [62, 96, 130, 166].map(x => bar(x, y, 24, i === 3 || x === 166 ? .6 : .28)))}</>}
    {kind === 'month' && <>{[56, 80, 104, 128, 152, 176].map(x => bar(x, 9, 16, .75))}{rows.map(y => bar(10, y, 36))}{rows.flatMap(y => [56, 80, 104, 128, 152, 176].map(x => bar(x, y, 16)))}</>}
  </svg>
}

export function BuilderStart({ spec, fresh, sources, onGo, onCancel }: { spec: BuilderSpec; /** a new report, not the one open now */ fresh: boolean; sources: Source[]; onGo: (p: { name: string; kind: ReportKind; source: string }) => void; onCancel: () => void }) {
  useNothingToExport()
  const [name, setName] = useState(fresh ? '' : spec.name)
  const [source, setSource] = useState(spec.source)
  const [picked, setPicked] = useState<ReportKind>(fresh ? 'list' : kindOf(spec))
  const can = kindsFor(sourceById(source))
  // a list with no dates has no months: back to a plain list rather than a report that cannot be drawn
  const kind = can.includes(picked) ? picked : 'list'
  const mods = [...new Set(sources.map(s => s.module))]
  return (
    <form className="card rs" data-testid="rb-start" onSubmit={e => { e.preventDefault(); onGo({ name: name.trim(), kind, source }) }}>
      <label className="field rs-title"><FieldLabel text="Report name" />
        <input value={name} maxLength={120} onChange={e => setName(e.target.value)} placeholder={t('e.g. Overdue invoices by customer')} data-testid="rs-name" /></label>
      <fieldset><legend>{t('Kind of report')}</legend>
        <div className="rs-kinds">{KINDS.map(k => {
          const ok = can.includes(k.id)
          return <label key={k.id} className={cx('rs-kind', kind === k.id && 'on', !ok && 'off')}>
            <input type="radio" name="rs-kind" checked={kind === k.id} disabled={!ok} onChange={() => setPicked(k.id)} data-testid={`rs-kind-${k.id}`} /><b>{t(k.label)}</b>
            <span className="rs-what">{ok ? t(k.what) : tf('Not for {name}.', { name: t(sourceById(source)?.label ?? '') })}</span><Sketch kind={k.id} /></label>
        })}</div></fieldset>
      <fieldset><legend>{t('What it is about')}</legend>
        <div className="rs-mods">{mods.map(m => <div key={m} className="rs-mod"><h3>{t(moduleById(m).label)}</h3>
          {sources.filter(s => s.module === m).map(s => <label key={s.id} className={cx('rs-src', source === s.id && 'on')}>
            <input type="radio" name="rs-source" checked={source === s.id} onChange={() => setSource(s.id)} data-testid={`rs-source-${s.id}`} /><span>{t(s.label)}</span></label>)}</div>)}</div></fieldset>
      <div className="rs-acts"><Btn type="submit" variant="primary" data-testid="rs-go">{t('Continue to the steps')} »</Btn>
        <Btn type="button" onClick={onCancel} data-testid="rs-cancel">Cancel</Btn></div>
    </form>
  )
}
