import { useEffect, useSyncExternalStore } from 'react'

/** Whether the screen on show is "Page not found" (UAT check 11 Dec: a wrong link lit up Reports in the menu, which
 *  told the user they were in Reports). The not-found screen marks itself while it is on show; the menu reads the mark
 *  and lights up no tab. */
let shown = false
const subs = new Set<() => void>()
const set = (v: boolean) => { if (shown !== v) { shown = v; subs.forEach(f => f()) } }
export const useNotFoundShown = () => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, () => shown, () => false)
/** Put inside the not-found screen. */
export function MarkNotFound() {
  useEffect(() => { set(true); return () => set(false) }, [])
  return null
}
