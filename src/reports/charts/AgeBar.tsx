/* What every ageing bar shares (UAT 22 Dec, issue 15). With one bucket filled, a bar that grows in from nothing leaves the
 * whole chart blank until it has grown, and longer when the browser pauses animation frames. So ageing bars are drawn at
 * once, and each one carries its value. */
import { fmtAED, fmtAEDShort } from '../../lib/util'

/** Spread after a chart's own animation props: the bar is there on the first paint. */
export const AGE_BAR = { isAnimationActive: false } as const

/** The value over a bar: in full to the fils, or short when several bars share a narrow chart. Nothing over an empty bucket. */
export const ageBarText = (value: unknown, short = false): string => {
  const v = Number(value ?? 0)
  return Math.abs(v) < 0.005 ? '' : short ? fmtAEDShort(v) : fmtAED(v)
}

/** Recharts fills in x, y, width and value for each bar. */
export function AgeBarLabel({ x, y, width, value, short }: { x?: number | string; y?: number | string; width?: number | string; value?: unknown; short?: boolean }) {
  const text = ageBarText(value, short)
  if (!text) return null
  return <text className="recharts-text age-bar-label" data-testid="age-bar-label" x={Number(x) + Number(width) / 2} y={Number(y) - 6} textAnchor="middle" fontSize={12} fontWeight={600} fill="#1a2b4a" direction="ltr">{text}</text>
}
