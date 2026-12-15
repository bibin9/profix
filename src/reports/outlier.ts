/** Round 12 (UAT pass 19, 15 Dec): a chart can name one bar that may dwarf the rest, such as opening stock on the stock
 *  ledger. When it is more than OUTLIER_RATIO times the next largest bar it is left out of the bars by default, so the
 *  other movements can be read, and a note under the chart gives its value and a button to put it back. */
export const OUTLIER_RATIO = 5

export function splitOutlier<T extends { name: string; value: number }>(data: readonly T[], name: string | undefined, show: boolean | null) {
  const item = name ? data.find(d => d.name === name) : undefined
  const nextMax = item ? Math.max(0, ...data.filter(d => d !== item).map(d => Math.abs(d.value))) : 0
  const shown = !item || nextMax <= 0 || (show ?? Math.abs(item.value) <= nextMax * OUTLIER_RATIO)
  return { item, nextMax, shown, bars: shown ? data : data.filter(d => d !== item) }
}
