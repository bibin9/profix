import { useEffect, useRef } from 'react'
import { useApp } from './store'

/** Runs `read` when Refresh is pressed (never on opening): for a screen whose own reading is not tied to the books, and
 *  for a settings form, which reads again only while nothing on it is waiting to be saved. */
export function useOnRefresh(read: () => void) {
  const { refreshTick } = useApp()
  const seen = useRef(refreshTick), run = useRef(read)
  useEffect(() => { run.current = read })
  useEffect(() => { if (seen.current !== refreshTick) { seen.current = refreshTick; run.current() } }, [refreshTick])
}
