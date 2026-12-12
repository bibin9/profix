/* Round 4 (UAT 12 Dec): the Bank & Cash and Items charts drew empty at desktop until the window was resized, and the stock
   chart grew slowly. Each chart now plays one short animation that always ends with the chart fully drawn, and a render that
   changes no figure does not start it over. Also H1: a short Home card reaches the bottom of its row, so no gap is left under it. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CHART_LIMIT_MS, CHART_MS, chartLive } from '../src/lib/motion'

const motion = readFileSync('src/lib/motion.tsx', 'utf8')
const bank = readFileSync('src/reports/charts/BankBalanceChart.tsx', 'utf8')
const stock = readFileSync('src/reports/charts/StockBranchChart.tsx', 'utf8')
const home = readFileSync('src/reports/home/home.css', 'utf8')

test('the animation runs when the chart first shows and when its figures change, never when motion is reduced', () => {
  assert.equal(chartLive(true, false, true), true)
  assert.equal(chartLive(false, true, true), true)
  assert.equal(chartLive(false, false, true), false)
  assert.equal(chartLive(true, true, false), false)
  assert.equal(chartLive(false, true, false), false)
})

test('the animation is short and has a hard stop shortly after it, counted from its start', () => {
  assert.ok(CHART_MS > 0 && CHART_MS <= 700, 'draws in quickly')
  assert.ok(CHART_LIMIT_MS > CHART_MS && CHART_LIMIT_MS <= 1500, 'a stalled animation is switched off soon after it should have ended')
  // the timer depends only on whether the animation is on, so new figures arriving while it runs do not push the stop back
  assert.match(motion, /setTimeout\(\(\) => setLive\(false\), limit\)[\s\S]{0,80}\}, \[live, limit\]\)/)
  assert.match(motion, /onAnimationEnd = useCallback\(\(\) => setLive\(false\), \[\]\)/)
})

test('Bank & Cash: both series use the bounded animation and the plotted points stay the same array between renders', () => {
  assert.match(bank, /const pts = useMemo\(\(\) => plotPoints\(s\), \[s\]\)\n  const anim = useChartMotion\(pts\)/)
  assert.equal((bank.match(/\{\.\.\.anim\}/g) ?? []).length, 2)
  assert.doesNotMatch(bank, /isAnimationActive=\{chartAnim\(\)\}/)
})

test('Items: the bars use the bounded animation and the chart data is kept until a figure changes', () => {
  assert.match(stock, /const data = useMemo\(\(\) => rows\.map\(/)
  assert.match(stock, /const anim = useChartMotion\(data\)/)
  assert.equal((stock.match(/\{\.\.\.anim\}/g) ?? []).length, 3)
  assert.doesNotMatch(stock, /isAnimationActive=\{chartAnim\(\)\}/)
})

test('Home H1: a card with one or two bars stretches to its row and centres its chart', () => {
  const tail = home.slice(home.lastIndexOf('round 4 (12 Dec, H1)'))
  assert.match(tail, /\.hd-grid > \.hw\.hw-few \{ align-self: stretch; \}/)
  assert.match(tail, /\.hd-grid > \.hw\.hw-few \.hw-body \{[^}]*flex: 1 1 auto;[^}]*justify-content: center;/)
  // the later rule wins over round 3's start alignment, which stays in the file
  assert.ok(home.lastIndexOf('align-self: stretch') > home.lastIndexOf('.hd-grid > .hw.hw-few { align-self: start; }'))
})
