import { useEffect, useRef } from 'react'

/** Runs only when one of the values really changes. An effect also runs when a kept screen shows again (Back), which would
 *  send its list to page 1 (26 Dec). */
export function useOnChange(values: readonly unknown[], run: () => void) {
  const was = useRef(values)
  useEffect(() => {
    const prev = was.current
    was.current = values
    if (prev.length !== values.length || prev.some((v, i) => !Object.is(v, values[i]))) run()
  })
}
