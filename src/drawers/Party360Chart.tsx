/* Round 3: the small twelve-month bar chart of the 360 view (net sales for a customer, purchases for a supplier, excl. VAT).
 * Loaded with the chart library only when the 360 view has a trend to draw. Click a month to list its documents below. */
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts'
import { isRtl, t as tx } from '../lib/i18n'
import { useSteadyChart } from '../lib/chartData'
import { fmtAED } from '../lib/util'
import { FC, fcTick } from '../reports/charts/fc'
import '../reports/charts/charts.css'

export interface P360Point { month: string; name: string; tick?: string; value: number }

function Tip({ active, payload }: { active?: boolean; payload?: readonly { payload?: unknown }[] }) {
  const p = active ? (payload?.[0]?.payload as P360Point | undefined) : undefined
  if (!p) return null
  return <div className="p360-tip"><b>{p.name}</b> <span className="num">{fmtAED(p.value)}</span></div>
}

export default function Party360Chart({ data, side, onPick }: { data: P360Point[]; side: 'customers' | 'suppliers'; onPick: (month: string) => void }) {
  // round 6: the draw-in always ends with the chart drawn (hard stop), and starts again only when a figure changes
  const anim = useSteadyChart(data).anim
  return (
    <div className="fc-chart fc-vars p360-chart" data-testid="p360-chart" role="img" aria-label={tx(side === 'customers' ? 'Net sales by month' : 'Purchases by month')}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 6, right: 4, bottom: 0, left: 4 }} barCategoryGap="18%">
          <XAxis reversed={isRtl()} dataKey="tick" tick={{ ...fcTick, fontSize: 10 }} tickLine={false} axisLine={{ stroke: 'var(--fc-grid)' }} interval="preserveStartEnd" minTickGap={4} />
          <Tooltip content={Tip} cursor={{ fill: 'rgba(50,117,204,.08)' }} />
          <Bar dataKey="value" fill={side === 'customers' ? FC.blue : FC.amber} radius={[3, 3, 0, 0]} maxBarSize={22} {...anim} cursor="pointer"
            onClick={(d: { payload?: P360Point }) => { if (d?.payload?.value) onPick(d.payload.month) }} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
