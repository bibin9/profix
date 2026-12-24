import { useCallback, useState } from 'react'
import { useApp } from './store'
import { ApiError } from './server'

/* WhatsApp PR 1 (22 Dec): one call to the server from a WhatsApp popup or panel. */
/** Runs one call to the server: busy while it runs, the server's reason kept to show in the popup if it refuses. */
export function useWaCall() {
  const { toast } = useApp()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const run = useCallback(async <T,>(fn: () => Promise<T>, ok?: string | ((r: T) => string)) => {
    setBusy(true); setErr('')
    try {
      const r = await fn()
      if (ok) toast('ok', typeof ok === 'function' ? ok(r) : ok)
      return r
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : (e as Error).message || 'Something went wrong.')
      return undefined
    } finally { setBusy(false) }
  }, [toast])
  return { busy, err, setErr, run }
}
