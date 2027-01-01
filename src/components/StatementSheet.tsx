/* A financial statement as one table (1 Jan, the user, as the income statements of NetSuite): its sections fold, and the Columns
   box puts the same amounts side by side per branch, department, project, cost centre, month, quarter or year. Used by Profit &
   Loss, Balance Sheet, Trial Balance and Cash Flow; the columns themselves come from lib/statementColumns.ts. */
import { createContext, useContext, useState, type ReactNode } from 'react'
import { ChevronRight, ChevronsDownUp, ChevronsUpDown } from 'lucide-react'
import { isTime, STMT_SPLITS, type StmtCol, type StmtSplit } from '../lib/statementColumns'
import { Btn } from './ui'
import { useFinancialStatements } from './statementTabs'
import { t, tf } from '../lib/i18n'
import { currencyCode, cx, fmtAED, fmtNum } from '../lib/util'
import './statementSheet.css'

/** The Columns choice. Like the dates, it carries over from one statement tab to the next. */
export function useStmtSplit(timeOnly = false) {
  const fs = useFinancialStatements()
  const [split, set] = useState<StmtSplit>(() => (fs?.dates.split as StmtSplit | undefined) ?? '')
  const ok = timeOnly && split && !isTime(split) ? '' : split
  const box = <label className="tf st-cols"><span>{t('Columns')}</span><select value={ok} onChange={e => { const v = e.target.value as StmtSplit; set(v); fs?.setDates({ split: v }) }} data-testid="fin-columns">
    {STMT_SPLITS.filter(([v]) => !timeOnly || !v || isTime(v)).map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}</select></label>
  return [ok, box] as const
}

export function useFolds() {
  const [closed, setClosed] = useState<Set<string>>(new Set())
  return { closed, toggle: (id: string) => setClosed(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n }), put: (ids: Iterable<string>) => setClosed(new Set(ids)) }
}
export type Folds = ReturnType<typeof useFolds>
/** Open all and Fold all, as on the grouped sales and purchase reports. */
export function FoldAll({ folds, ids }: { folds: Folds; ids: () => string[] }) {
  return <span className="st-folds"><Btn size="sm" icon={<ChevronsUpDown size={15} />} onClick={() => folds.put([])} data-testid="st-open-all">Open all</Btn><Btn size="sm" icon={<ChevronsDownUp size={15} />} onClick={() => folds.put(ids())} data-testid="st-fold-all">Fold all</Btn></span>
}

/** Set inside a statement that is split into columns. */
const Split = createContext(false)
/** One amount per column, the total last. A statement that is not split has the one amount it always had. */
export function Amounts({ v, show }: { v: number[]; show?: (n: number) => string }) {
  const one = !useContext(Split)
  return <>{v.map((n, i) => <td key={i} className={cx('num', !one && !show && n < -0.005 && 'neg')}>{show && (one || Math.abs(n) >= 0.005) ? show(n) : one ? fmtAED(n) : Math.abs(n) < 0.005 ? <span className="muted">–</span> : fmtNum(n)}</td>)}</>
}
/** A section's name, folding what is under it. Folded, it shows the section's total. */
export function SectionHead({ title, id, folds, total, show }: { title: string; id: string; folds: Folds; total: number[]; show?: (n: number) => string }) {
  const open = !folds.closed.has(id)
  return <tr className="st-head" data-testid={`st-head-${id}`}><td colSpan={open ? total.length + 1 : 1}><button type="button" className="grp-toggle" onClick={() => folds.toggle(id)} aria-expanded={open} aria-label={tf(open ? 'Fold {name}' : 'Open {name}', { name: title })}><ChevronRight size={14} className={cx('grp-chev', open && 'open')} aria-hidden /></button>{title}</td>{!open && <Amounts v={total} show={show} />}</tr>
}
/** The table around the rows: split into columns it scrolls sideways under its headings, with the names staying in view. */
export function Sheet({ testid, name, cols, ends, tree, head, children }: { testid: string; name: string; cols: StmtCol[]
  /** the columns are balances on a day, so there is no total of them */ ends?: (c: StmtCol) => string; tree?: boolean
  /** the headings of the statement while it is not split */ head?: ReactNode; children: ReactNode }) {
  const table = <table className={cx('dt statement', tree && 'grp-tree', cols.length > 0 && 'st-split', cols.length > 0 && !ends && 'st-sum')} data-testid={testid}>
    {cols.length ? <thead><tr><th>{tf('Amounts in {currency}', { currency: currencyCode() })}</th>{cols.map(c => <th key={c.id} className="num">{ends ? ends(c) : t(c.label)}</th>)}{!ends && <th className="num">{t('Total')}</th>}</tr></thead> : head}
    <tbody>{children}</tbody></table>
  return cols.length ? <div className="table-wrap st-wrap" tabIndex={0} role="region" aria-label={name}><Split value>{table}</Split></div> : table
}
