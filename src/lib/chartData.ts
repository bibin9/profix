/* Chart data that keeps its identity while its figures stay the same (round 6, UAT 14 Dec).
   Report screens built their chart data afresh on every render, and recharts starts a chart's draw-in over each time it
   gets a new array, so a report that re-rendered while its charts drew in (filters read, figures loading, pointer over the
   table) kept them at the first frame: axes and no bars, on every visit. Home builds its chart data once (useMemo), which
   is why its charts drew. */
import { useState } from 'react'
import { CHART_LIMIT_MS, useChartMotion } from './motion'

/** True when two chart data sets hold the same figures (same JSON), so a chart can keep the older array. */
export function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true
  try { return JSON.stringify(a) === JSON.stringify(b) } catch { return false }
}

/** The chart's data, kept as the same array until a figure in it changes. */
export function useStableData<T>(data: T): T {
  const [kept, setKept] = useState(data)
  if (kept !== data && !sameData(kept, data)) { setKept(() => data); return data }
  return kept
}

/** useChartMotion for a chart whose data may be built on every render: the data is kept stable first, then the draw-in
 *  runs when it first shows and when a figure changes, and always ends with the chart drawn (hard stop). */
export function useSteadyChart<T>(data: T, limit = CHART_LIMIT_MS): { data: T; anim: ReturnType<typeof useChartMotion> } {
  const steady = useStableData(data)
  const anim = useChartMotion(steady, limit)
  return { data: steady, anim }
}
