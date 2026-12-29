/* 29 Dec (client): one cost centre for the whole document, picked in its header on every sales, purchase and journal screen, and
 * line-wise only where a line goes somewhere else. The lines are in a side panel, so the line grid keeps one compact row per item. */
import { useState, type ReactNode } from 'react'
import { t, tf } from '../lib/i18n'
import { fmtQty } from '../lib/util'
import { useApp } from '../lib/store'
import type { Data } from '../lib/types'
import { Btn } from './ui'
import { ListSelect, listName } from './ListSelect'
import { SidePanel } from './SidePanel'

export interface CcLine {
  key: string | number; name: ReactNode; sub?: ReactNode; cc?: string
  /** the cost centre the line has by itself (its item's), when neither the line nor the document names one */
  own?: string
  set?: (v: string) => void
}
/** A document's item lines, as the forms and the saved documents keep them. */
interface CcItem { sku: string; qty: number; cc?: string }
export const ccName = (d: Data, code?: string | null) => listName(d, 'cost_centre', code)
/** Where the sales of a salesman go: their employee record's own cost centre, else their department's. */
export const salesmanCc = (d: Data, id?: string) => (id ? (d.salesmen ?? []).find(s => s.id === id)?.costCentre : undefined)
/** The cost centre a sale has when none is picked: the customer's, else the salesman's. */
export const saleCc = (d: Data, customerId?: string, salesmanId?: string) => d.customers.find(c => c.id === customerId)?.costCentre || salesmanCc(d, salesmanId)

/** The lines of a document as the panel lists them: by item, and the item's own cost centre behind the blank choice. */
function useItemLines<L extends CcItem>(items?: L[], onItems?: (f: (ls: L[]) => L[]) => void): CcLine[] | undefined {
  const { idx } = useApp()
  return items?.map((l, i) => { const it = idx.items.get(l.sku)
    return { key: i, name: l.sku, sub: `${it?.name ?? ''} · ${fmtQty(l.qty)} ${it?.uom ?? ''}`, cc: l.cc, own: it?.costCentre, ...(onItems ? { set: (v: string) => onItems(ls => ls.map((x, j) => (j === i ? { ...x, cc: v } : x))) } : {}) } }).filter(l => l.name)
}

/** fallback: the cost centre that applies while the header is left blank; blank: what to call the blank choice when there is none. */
export function CostCentreField<L extends CcItem>({ value, onChange, lines: given, items, onItems, fallback, blank = 'Not set', testid }: {
  value: string; onChange: (v: string) => void; /** lines that are not items (a journal's) */ lines?: CcLine[]; items?: L[]; onItems?: (f: (ls: L[]) => L[]) => void; fallback?: string; blank?: string; testid: string
}) {
  const { idx } = useApp()
  const byItem = useItemLines(items, onItems), lines = given ?? byItem
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const name = (c?: string | null) => ccName(idx.data, c)
  const own = (lines ?? []).filter(l => l.cc && l.cc !== value).length
  const auto = (c?: string) => (c ? tf('Default: {name}', { name: name(c) }) : t(blank))
  return (
    <div className="cc-field">
      <ListSelect list="cost_centre" value={value} onChange={onChange} blank={auto(fallback)} testid={testid} aria-label={t('Cost centre')} />
      {!!lines?.length && <button type="button" className="link small cc-by-line" onClick={e => setAnchor(e.currentTarget)} data-testid={`${testid}-lines-open`}>{own ? tf('By line ({n})', { n: own }) : t('By line')}</button>}
      {anchor && <SidePanel title="Cost centre by line" sub={t('Leave a line blank to use the one chosen for the whole document.')} anchor={anchor} onClose={() => setAnchor(null)} testid={`${testid}-lines`}>
        <div className="cc-lines">{(lines ?? []).map((l, i) => <div key={l.key} className="cc-line">
          <div className="cc-line-name"><b>{l.name}</b>{l.sub && <div className="small muted">{l.sub}</div>}</div>
          <ListSelect list="cost_centre" value={l.cc ?? ''} onChange={v => l.set?.(v)} blank={value ? tf('Same as the document: {name}', { name: name(value) }) : auto(l.own || fallback)} testid={`${testid}-line-${i}`} aria-label={tf('Cost centre line {n}', { n: i + 1 })} />
        </div>)}</div>
        {own > 0 && <Btn size="sm" onClick={() => (lines ?? []).forEach(l => l.set?.(''))} data-testid={`${testid}-lines-clear`}>Use the same for all lines</Btn>}
      </SidePanel>}
    </div>
  )
}

/** On a saved document: the cost centre chosen on it, and which lines have their own. */
export function CostCentreShown({ cc, lines: given, items, testid }: { cc?: string | null; lines?: CcLine[]; items?: CcItem[]; testid: string }) {
  const { idx } = useApp()
  const byItem = useItemLines(items), lines = given ?? byItem
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const own = (lines ?? []).filter(l => l.cc && l.cc !== cc)
  return <span data-testid={testid}>{cc ? ccName(idx.data, cc) : own.length ? null : <span className="muted">{t('Default')}</span>}
    {own.length > 0 && <>{cc ? ' ' : ''}<button type="button" className="link small" onClick={e => setAnchor(e.currentTarget)} data-testid={`${testid}-lines-open`}>{cc ? tf('{n} by line', { n: own.length }) : t('By line')}</button></>}
    {anchor && <SidePanel title="Cost centre by line" anchor={anchor} onClose={() => setAnchor(null)} testid={`${testid}-lines`}>
      <div className="cc-lines">{(lines ?? []).map(l => <div key={l.key} className="cc-line"><div className="cc-line-name"><b>{l.name}</b>{l.sub && <div className="small muted">{l.sub}</div>}</div><span>{ccName(idx.data, l.cc || cc) || t('Default')}</span></div>)}</div>
    </SidePanel>}</span>
}
