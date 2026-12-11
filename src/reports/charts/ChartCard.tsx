/* The frame of a chart on an ordinary page (four charts, 12 Dec): one title, a short line saying the period and what is
 * counted, the chart or its table, and a legend. It follows the Home widgets' look (rounded card, navy tooltip, the
 * same metric colours) and the page's light or dark theme; it works right to left and on a 390px phone. */
import type { ReactNode } from 'react'
import { BarChart3, Table2 } from 'lucide-react'
import { t as tr } from '../../lib/i18n'
import './charts.css'

export function ChartCard({ title, sub, tools, legend, children, testid, table, setTable }: {
  title: string; sub: ReactNode; tools?: ReactNode; legend?: ReactNode; children: ReactNode; testid: string; table?: boolean; setTable?: (v: boolean) => void
}) {
  const hid = `${testid}-h`
  return (
    <section className="fc card" aria-labelledby={hid} data-testid={testid}>
      <header className="fc-head">
        <div className="fc-titles"><h3 id={hid}>{title}</h3><p className="fc-sub">{sub}</p></div>
        <div className="fc-tools">{tools}
          {setTable && <button type="button" className="fc-tool" aria-pressed={!!table} onClick={() => setTable(!table)} data-testid={`${testid}-table`} title={tr(table ? 'Show the chart' : 'Show as a table')}>
            {table ? <BarChart3 size={15} aria-hidden /> : <Table2 size={15} aria-hidden />}<span>{tr(table ? 'Chart' : 'Table')}</span></button>}
        </div>
      </header>
      <div className="fc-body">{children}</div>
      {legend && <div className="fc-legend">{legend}</div>}
    </section>
  )
}

export function FcEmpty({ children }: { children: ReactNode }) {
  return <div className="fc-empty" role="status"><p>{children}</p></div>
}

export interface FcTipRow { label: string; value: string; tone?: string }
export function FcTip({ title, rows, hint }: { title: string; rows: FcTipRow[]; hint?: string }) {
  return <div className="fc-tip" role="status"><b>{title}</b>{rows.map(r => <div key={r.label} className="fc-tip-row"><span>{r.tone && <i style={{ background: r.tone }} aria-hidden />}{r.label}</span><span className="num">{r.value}</span></div>)}{hint && <em>{hint}</em>}</div>
}

/** A plain table of the chart's figures: the first column names the row, the rest are numbers. */
export function FcTable({ caption, cols, rows, testid }: { caption: string; cols: string[]; rows: { key: string; cells: ReactNode[]; flag?: boolean }[]; testid: string }) {
  return (
    <div className="fc-table-wrap" tabIndex={0} role="region" aria-label={caption}><table className="dt fc-table" data-testid={testid}>
      <caption className="sr-only">{caption}</caption>
      <thead><tr>{cols.map((c, i) => <th key={c} scope="col" className={i ? 'num' : undefined}>{c}</th>)}</tr></thead>
      <tbody>{rows.map(r => <tr key={r.key} className={r.flag ? 'fc-flag' : undefined}>{r.cells.map((c, i) => i === 0 ? <th key={i} scope="row">{c}</th> : <td key={i} className="num">{c}</td>)}</tr>)}</tbody>
    </table></div>
  )
}

/** A legend entry: a swatch (a square for columns, a bar for a line) and its name, so colour is never the only clue. */
export function FcKey({ color, label, line, mark }: { color: string; label: string; line?: boolean; mark?: ReactNode }) {
  return <span className="fc-key">{mark ?? <i className={line ? 'ln' : undefined} style={{ background: color }} aria-hidden />}{label}</span>
}
