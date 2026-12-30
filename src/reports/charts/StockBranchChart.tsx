/* Stock by branch, with the items below reorder level marked (four charts, 12 Dec). For one item: its quantity on hand in
 * each branch, the branch's column red and labelled "Below reorder" where a warehouse of the branch is below the item's
 * reorder level. For all items: the value at cost (or, without the right to see stock value, the number of items) in each
 * branch, split into what is fine and what is below reorder level. Used on the Items page and in the item's panel; loaded
 * with the chart library only when shown. */
import { WrapSelect } from '../../components/MasterSelect'
import { WrapTick } from './WrapTick'
import { useMemo, useState } from 'react'
import { ItemOptions } from '../../components/LazyOptions'
import { AlertTriangle } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useApp } from '../../lib/store'
import { costRestricted } from '../../lib/costAccess'
import { t as tr, isRtl, listComma } from '../../lib/i18n'
import { useChartMotion } from '../../lib/motion'
import { currencyCode, fmtDate, fmtQty, today } from '../../lib/util'
import { lowItemsNote, stockByBranch, stockChartItems, type BranchStock } from './stockBranch'
import { ChartCard, FcEmpty, FcKey, FcTable, FcTip, type FcTipRow } from './ChartCard'
import { FC, fcAxisNum, fcMoney, fcTick } from './fc'

const Warn = () => <AlertTriangle size={13} color="var(--fc-low)" aria-hidden />
/* Round 8: stock at or above reorder level carries no status, so its bars are the brand teal, not blue; red stays for below
   reorder level. */

export default function StockByBranchCard({ sku: fixed, picker }: { sku?: string; picker?: boolean }) {
  const { idx, prefs, branchesAllowed, shown, can } = useApp()
  const T = today()
  // stock value is shown only to those who may see it, as on Home (finance, or posting stock)
  // SME review P1: never where the server withholds cost, where every value would read 0
  const seeValue = (shown('finance') || can('inventory', 'post')) && !costRestricted(idx.data)
  const [chosen, setChosen] = useState<string>('all')
  const [measure, setMeasure] = useState<'value' | 'items'>('value')
  const [table, setTable] = useState(false)
  const sku = fixed ?? (chosen === 'all' ? null : chosen)
  const item = sku ? idx.items.get(sku) : undefined
  const by: 'qty' | 'value' | 'items' = sku ? 'qty' : seeValue && measure === 'value' ? 'value' : 'items'
  const branchKey = branchesAllowed === 'all' ? 'all' : branchesAllowed.join(',')
  const rows = useMemo(() => stockByBranch(idx, T, { branch: prefs.branch, branches: branchKey === 'all' ? 'all' : branchKey.split(',') }, sku), [idx, T, prefs.branch, branchKey, sku])
  // kept as the same array until the figures change, so a render for any other reason does not start the bars over (round 4)
  const data = useMemo(() => rows.map(r => ({ ...r, ok: by === 'value' ? Math.max(0, r.value - r.lowValue) : r.okItems, bad: by === 'value' ? r.lowValue : r.lowItems, label: r.lowItems ? tr('Below reorder') : '' })), [rows, by, prefs.lang])
  const anim = useChartMotion(data)
  const anyLow = rows.some(r => r.lowItems > 0)
  const anyStock = rows.some(r => r.qty || r.lowItems)
  const unit = by === 'qty' ? item?.uom ?? '' : by === 'value' ? currencyCode() : tr('items')
  const scope = prefs.branch === 'all' ? tr('All branches') : idx.branches.get(prefs.branch)?.name ?? prefs.branch
  const tip = ({ active, payload }: { active?: boolean; payload?: readonly { payload?: unknown }[] }) => {
    const r = active ? (payload?.[0]?.payload as BranchStock | undefined) : undefined
    if (!r) return null
    const lines: FcTipRow[] = by === 'qty'
      ? [{ label: tr('On hand'), value: `${fmtQty(r.qty)} ${unit}`, tone: r.lowItems ? FC.low : FC.teal }, { label: tr('Reserved'), value: fmtQty(r.reserved) }, { label: tr('Available'), value: fmtQty(r.available) },
        { label: tr('Reorder level'), value: `${fmtQty(item?.reorderLevel ?? 0)} ${tr('per warehouse')}` }, ...(seeValue ? [{ label: tr('Value at cost'), value: fcMoney(r.value) }] : [])]
      : [...(seeValue ? [{ label: tr('Value at cost'), value: fcMoney(r.value) }, { label: tr('of which in items below reorder level'), value: fcMoney(r.lowValue), tone: FC.low }] : []),
        { label: tr('Items in stock'), value: String(r.items) }, { label: tr('Items below reorder level'), value: String(r.lowItems), tone: FC.low }]
    return <FcTip title={r.name} rows={lines} hint={r.lowWhs.length ? `${tr('Below reorder level at')}: ${r.lowWhs.join(', ')}` : undefined} />
  }
  // stock items only: a service or non-stock item has no stock to chart (round 3)
  const items = useMemo(() => (picker ? stockChartItems([...idx.data.items]) : []), [picker, idx.data.items])
  const tools = <>
    {picker && <WrapSelect value={chosen} onChange={e => setChosen(e.target.value)} aria-label={tr('Item')} data-testid="stock-chart-item" data-rec-kind="item">
      <option value="all">{tr('All items')}</option>
      <ItemOptions items={items} value={chosen} />
    </WrapSelect>}
    {!sku && seeValue && <select value={measure} onChange={e => setMeasure(e.target.value as 'value' | 'items')} aria-label={tr('Show')} data-testid="stock-chart-measure">
      <option value="value">{tr('Value at cost')}</option><option value="items">{tr('Number of items')}</option>
    </select>}
  </>
  const what = by === 'qty' ? `${tr('Quantity on hand')}, ${unit}` : by === 'value' ? `${tr('Stock value at average cost')}, ${unit}` : tr('Number of items in stock')
  const sub = <>{fmtDate(T)} · {scope} · {what}{item ? ` · ${tr('reorder level')} ${fmtQty(item.reorderLevel)} ${item.uom}` : ''}</>
  const title = sku ? tr('Stock by branch') : tr('Stock by branch, all items')
  const height = Math.max(150, Math.min(420, 46 * data.length + 50))
  const legend = anyStock && <>
    <FcKey color={FC.teal} label={tr(sku ? 'At or above reorder level' : by === 'value' ? 'Stock of items at or above reorder level' : 'Items at or above reorder level')} />
    <FcKey color={FC.low} label={tr(sku ? 'Below reorder level in the branch' : by === 'value' ? 'Stock of items below reorder level' : 'Items below reorder level')} />
    {anyLow && <FcKey color={FC.low} label={tr('marked “Below reorder”')} mark={<Warn />} />}
  </>
  return (
    <ChartCard title={title} sub={sub} tools={tools} legend={legend} testid={sku && !picker ? 'item-stock-chart' : 'stock-chart'} table={table} setTable={rows.length ? setTable : undefined}>
      {!rows.length ? <FcEmpty>{tr('No warehouse in this branch.')}</FcEmpty> : !anyStock ? <FcEmpty>{tr(sku ? 'No stock of this item in these branches.' : 'No stock in these branches.')}</FcEmpty> : table
        ? <FcTable testid="stock-chart-tbl" caption={title} cols={by === 'qty' ? [tr('Branch'), tr('On hand'), tr('Reserved'), tr('Available'), tr('Below reorder at')] : [tr('Branch'), ...(seeValue ? [tr('Value at cost'), tr('Below reorder (value)')] : []), tr('Items in stock'), tr('Items below reorder level')]}
          rows={rows.map(r => ({ key: r.branchId, flag: r.lowItems > 0, cells: by === 'qty'
            ? [r.name, fmtQty(r.qty), fmtQty(r.reserved), fmtQty(r.available), r.lowWhs.join(', ') || '–']
            : [r.name, ...(seeValue ? [fcMoney(r.value), fcMoney(r.lowValue)] : []), String(r.items), String(r.lowItems)] }))} />
        : <div className="fc-chart" style={{ height }} data-testid="stock-chart-plot">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} layout="vertical" margin={{ top: 4, right: 24, bottom: 4, left: 4 }} barCategoryGap="28%" accessibilityLayer>
              <CartesianGrid horizontal={false} stroke={FC.grid} />
              <XAxis reversed={isRtl()} type="number" tick={fcTick} tickFormatter={by === 'value' ? fcAxisNum : (v: number) => fmtQty(v)} allowDecimals={false}
                label={{ value: unit, position: isRtl() ? 'insideBottomLeft' : 'insideBottomRight', offset: -2, fontSize: 11, fill: 'var(--fc-axis)' }} height={36} />
              <YAxis orientation={isRtl() ? 'right' : 'left'} type="category" dataKey="name" tick={tk => <WrapTick {...tk} axis="y" px={104} fontSize={12} fill="var(--fc-axis)" />} width={104} interval={0} tickLine={false} />
              <Tooltip content={tip} cursor={{ fill: 'rgba(8,127,131,.08)' }} />
              <ReferenceLine x={0} stroke="var(--fc-axis)" />
              {by === 'qty'
                ? <Bar dataKey="qty" name={tr('On hand')} radius={isRtl() ? [4, 0, 0, 4] : [0, 4, 4, 0]} maxBarSize={26} {...anim}>
                  {data.map(d => <Cell key={d.branchId} fill={d.lowItems ? FC.low : FC.teal} />)}
                  <LabelList dataKey="label" position={isRtl() ? 'left' : 'right'} fontSize={11} fill="var(--fc-low)" />
                </Bar>
                : [<Bar key="ok" dataKey="ok" stackId="s" name={tr('At or above reorder level')} fill={FC.teal} maxBarSize={26} {...anim} />,
                  <Bar key="bad" dataKey="bad" stackId="s" name={tr('Below reorder level')} fill={FC.low} radius={isRtl() ? [4, 0, 0, 4] : [0, 4, 4, 0]} maxBarSize={26} {...anim}>
                    <LabelList dataKey="label" position={isRtl() ? 'left' : 'right'} fontSize={11} fill="var(--fc-low)" />
                  </Bar>]}
            </BarChart>
          </ResponsiveContainer>
        </div>}
      {anyLow && !table && <p className="fc-stats fc-low-note" data-testid="stock-chart-low"><span className="fc-bad"><Warn /> {sku
        ? `${tr('Below reorder level at')}: ${rows.flatMap(r => r.lowWhs).join(listComma())}`
        : lowItemsNote(rows.reduce((s, r) => s + r.lowItems, 0))}</span></p>}
    </ChartCard>
  )
}
