import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type InputHTMLAttributes } from 'react'
import { cx } from '../lib/util'

/** A text box for a name (customer, supplier, item). 30 Dec (client): a name longer than its box shows in full, on as many
 *  lines as it needs. It is still a plain input: while it is typed in, it is one line as before, and the box keeps its height.
 *  `twoWide`: in a form's grid the box takes two columns, like the dropdowns that name a customer, supplier or item. */
export function NameInput({ twoWide, ...rest }: InputHTMLAttributes<HTMLInputElement> & { twoWide?: boolean }) {
  const ref = useRef<HTMLInputElement>(null)
  const [full, setFull] = useState<{ text: string; style: CSSProperties } | null>(null)
  const check = () => {
    const el = ref.current
    if (!el) return
    const cs = getComputedStyle(el)
    const next = el.value && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1
      ? { text: el.value, style: { font: cs.font, paddingInline: cs.paddingInlineStart, paddingBlock: cs.paddingTop, borderWidth: cs.borderTopWidth } } : null
    setFull(p => (JSON.stringify(p) === JSON.stringify(next) ? p : next))
  }
  useLayoutEffect(check)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => check()); ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const testid = (rest as { 'data-testid'?: string })['data-testid']
  return <span className={cx('name-in', full && 'name-in-long', twoWide && 'name-in-wide')}>
    <input ref={ref} {...rest} />
    {full && <span className="name-in-full" style={full.style} aria-hidden="true" data-testid={testid ? `${testid}-full` : undefined}>{full.text}</span>}
  </span>
}
