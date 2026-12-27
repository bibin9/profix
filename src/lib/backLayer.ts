/** The panels, popups and sheets open over a screen, newest on top. The browser's or the phone's back closes the top one and
 *  stays on the screen, as the Back button in a panel does (26 Dec: it used to leave the whole screen). */
import { useEffect, useRef } from 'react'

const layers: { close: () => void }[] = []
/** Closes the top one, once `first` has put the address back. False when nothing is open. */
export function closeTopLayer(first: () => void): boolean {
  const top = layers.at(-1)
  if (!top) return false
  first(); top.close()
  return true
}
/** While shown (and `on`), the browser's back does `close` instead of leaving the screen. */
export function useBackLayer(close: () => void, on = true) {
  const now = useRef(close)
  useEffect(() => { now.current = close })
  useEffect(() => {
    if (!on) return
    const layer = { close: () => now.current() }
    layers.push(layer)
    return () => { layers.splice(layers.indexOf(layer), 1) }
  }, [on])
}
