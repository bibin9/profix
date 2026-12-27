/** 20 Dec (client): a chart's name labels (customer, supplier, item...) show the whole name, wrapped onto as many lines
 *  as it needs, instead of being cut with "…". Used as a recharts axis tick: on a category Y axis (horizontal bars) the
 *  lines are centred on the bar, ending at the axis; on an X axis they sit under the tick, centred on it. */
export const LINE_H = 13
/** The user's text size, set by the store as it renders. The same steps as --tz in grid-tools.css, which sizes the letters. */
let zoom = 1
const STEPS: Record<string, number> = { smaller: .867, small: .933, large: 1.1, larger: 1.2 }
export const setChartZoom = (size: string | undefined, presenting = false) => { zoom = presenting ? 1 : STEPS[size ?? ''] ?? 1 }
export const chartZoom = () => zoom
/** The height of one line of a chart's names at the user's text size. */
export const lineH = () => LINE_H * zoom

/** Split a name into lines of at most `max` characters, at spaces where it can; a single longer word is broken. */
export function wrapName(text: string, max: number): string[] {
  const m = Math.max(4, Math.floor(max))
  const out: string[] = []
  let cur = ''
  for (const word of String(text ?? '').split(/\s+/).filter(Boolean)) {
    let w = word
    while (w.length > m) { if (cur) { out.push(cur); cur = '' } out.push(w.slice(0, m)); w = w.slice(m) }
    if (!cur) cur = w
    else if ((cur + ' ' + w).length <= m) cur += ' ' + w
    else { out.push(cur); cur = w }
  }
  if (cur) out.push(cur)
  return out.length ? out : ['']
}
/** How many characters of a label fit in `px` at a font size (an average character is a little over half its size). */
export const charsIn = (px: number, fontSize = 12) => Math.max(4, Math.floor(px / (fontSize * zoom * 0.56)))
/** The most lines any of the names takes at that width: used to give the chart room for them. With larger letters the
 *  6px WrapTick keeps between two names decides the line count more often, so it is counted here too. */
export const mostLines = (names: string[], px: number, fontSize = 12) => names.reduce((a, n) => Math.max(a, wrapName(n, charsIn(zoom > 1 ? px - 6 : px, fontSize)).length), 1)

type TickProps = { x?: number | string; y?: number | string; payload?: { value?: unknown }; textAnchor?: string; fill?: string; fontSize?: number | string; visibleTicksCount?: number; width?: number | string }
/** `axis` y: a category Y axis `px` wide; x: an X axis whose ticks are `px` apart (or the axis width / ticks). */
export function WrapTick({ axis, px, fontSize = 12, fill, format, ...p }: TickProps & { axis: 'x' | 'y'; px?: number; format?: (v: string) => string; fill?: string }) {
  const x = Number(p.x ?? 0), y = Number(p.y ?? 0)
  const raw = String(p.payload?.value ?? '')
  const text = format ? format(raw) : raw
  const room = px ?? (axis === 'x' && p.width && p.visibleTicksCount ? Number(p.width) / p.visibleTicksCount : 120)
  const lines = wrapName(text, charsIn(room - 6, Number(fontSize)))
  const color = fill ?? 'currentColor'
  if (axis === 'y') {
    const top = y - ((lines.length - 1) * lineH()) / 2
    return <text x={x} y={top} textAnchor={(p.textAnchor ?? 'end') as 'start' | 'middle' | 'end'} fill={color} fontSize={fontSize} dominantBaseline="central" data-full-name={text}>
      {lines.map((l, i) => <tspan key={i} x={x} dy={i ? lineH() : 0}>{l}</tspan>)}</text>
  }
  return <text x={x} y={y + 4} textAnchor="middle" fill={color} fontSize={fontSize} dominantBaseline="hanging" data-full-name={text}>
    {lines.map((l, i) => <tspan key={i} x={x} dy={i ? lineH() : 0}>{l}</tspan>)}</text>
}
