import { useLayoutEffect } from 'react'
import { t } from './i18n'

/* UAT review, 31 Dec: Delivery Notes showed "0 delivery notes" and 0 on every tab for a moment, then the real numbers. A figure
   that is not known yet is never a 0. While a screen is still reading its own figures it says so with useReading(true): the
   page is marked aria-busy, and its cards, tab counts, record counts and empty lists show … until the answer is in
   (styles/reading.css). Every screen that reads its own rows calls it once, beside the state that is null until then. */
let reading = 0
const mark = () => {
  const m = document.getElementById('main')
  if (!m) return
  if (reading > 0) { m.setAttribute('aria-busy', 'true'); m.style.setProperty('--reading', JSON.stringify(t('Loading…'))) } else m.removeAttribute('aria-busy')
}
export function useReading(on: boolean) {
  useLayoutEffect(() => {
    if (!on) return
    reading++; mark()
    return () => { reading--; mark() }
  }, [on])
}
/** A count in brackets on a button or tab, "(3)"; nothing while it is not known yet. */
export const inBrackets = (n: number, known: boolean) => (known ? ` (${n})` : '')
