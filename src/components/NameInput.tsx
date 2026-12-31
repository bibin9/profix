import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type InputHTMLAttributes } from 'react'
import { cx } from '../lib/util'

let pen: CanvasRenderingContext2D | null = null
/** How wide a text is in a box's own letters. */
const textWidth = (text: string, font: string) => {
  pen ??= document.createElement('canvas').getContext('2d')
  if (!pen) return 0
  pen.font = font
  return Math.ceil(pen.measureText(text).width)
}
/** The arrow the browser draws over a box that has a list of suggestions. */
const ARROW = 26

/** A text box for a name (customer, supplier, item). 30 Dec (client): a name longer than its box shows in full, on as many
 *  lines as it needs. It is still a plain input: while it is typed in, it is one line as before, and the box keeps its height.
 *  `twoWide`: in a form's grid the box takes two columns, like the dropdowns that name a customer, supplier or item.
 *  31 Dec (client): a report's filter box with a list of suggestions does the same. The name shows in full as soon as it is
 *  picked, not only after leaving the box, and a filter bar gives the box the width its name needs (`--name-need`). */
export function NameInput({ twoWide, ...rest }: InputHTMLAttributes<HTMLInputElement> & { twoWide?: boolean }) {
  const ref = useRef<HTMLInputElement>(null)
  const [full, setFull] = useState<{ text: string; style: CSSProperties } | null>(null)
  const [typing, setTyping] = useState(false)
  const [need, setNeed] = useState(0)
  const check = () => {
    const el = ref.current
    if (!el) return
    const cs = getComputedStyle(el), arrow = el.getAttribute('list') ? ARROW : 0
    const wide = arrow ? textWidth(el.value, `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`) + parseFloat(cs.paddingInlineStart) + parseFloat(cs.paddingInlineEnd) + arrow : 0
    // the box does not grow under the fingers: its width follows the name once it is picked or typed
    if (!typing) setNeed(wide ? wide + 4 : 0)
    const next = el.value && el.clientWidth > 0 && (el.scrollWidth > el.clientWidth + 1 || wide > el.offsetWidth - 2 * parseFloat(cs.borderTopWidth))
      ? { text: el.value, style: { fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontWeight: cs.fontWeight, fontStyle: cs.fontStyle, paddingInlineStart: cs.paddingInlineStart, paddingInlineEnd: arrow ? `${arrow}px` : cs.paddingInlineStart, paddingBlock: cs.paddingTop, borderWidth: cs.borderTopWidth } } : null
    setFull(p => (JSON.stringify(p) === JSON.stringify(next) ? p : next))
  }
  const latest = useRef(check)
  latest.current = check
  useLayoutEffect(check)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const again = () => latest.current()
    const ro = new ResizeObserver(again); ro.observe(el)
    // measured again once the app's own letters have loaded: they are wider than the ones shown before
    document.fonts?.addEventListener?.('loadingdone', again)
    return () => { ro.disconnect(); document.fonts?.removeEventListener?.('loadingdone', again) }
  }, [])
  const testid = (rest as { 'data-testid'?: string })['data-testid']
  return <span className={cx('name-in', full && 'name-in-long', typing && 'name-in-typing', need > 0 && !!rest.value && 'name-in-need', twoWide && 'name-in-wide')} style={need ? { '--name-need': `${need}px` } as CSSProperties : undefined}>
    <input ref={ref} {...rest}
      onFocus={e => { setTyping(true); rest.onFocus?.(e) }} onBlur={e => { setTyping(false); rest.onBlur?.(e) }}
      onPointerDown={e => { setTyping(true); rest.onPointerDown?.(e) }} onKeyDown={e => { if (e.key !== 'Tab') setTyping(true); rest.onKeyDown?.(e) }}
      onChange={e => {
        // picked from the list, not typed
        const how = (e.nativeEvent as InputEvent).inputType
        if (rest.list && (!how || how === 'insertReplacementText')) setTyping(false)
        rest.onChange?.(e)
      }} />
    {full && <span className="name-in-full" style={full.style} aria-hidden="true" data-testid={testid ? `${testid}-full` : undefined}>{full.text}</span>}
  </span>
}
