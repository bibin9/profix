import { useEffect, useRef, type DependencyList } from 'react'

/** Reads something into a form the user then edits. It runs when the screen opens and when one of `deps` changes, but not
 *  when a kept screen shows again (Back), which would write over what the user typed and had not saved yet (26 Dec). */
export function useLoadOnce(load: () => void, deps: DependencyList) {
  const was = useRef<DependencyList | null>(null)
  useEffect(() => {
    if (was.current && was.current.length === deps.length && was.current.every((v, i) => Object.is(v, deps[i]))) return
    was.current = deps
    load()
  })
}
