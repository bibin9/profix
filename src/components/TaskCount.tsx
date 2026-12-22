import { useEffect, useState } from 'react'
import { useApp } from '../lib/store'
import { tasksOnServer } from '../lib/process'

/** How many approvals wait for this user, beside My Tasks in the menu. Read when the menu opens and when the books reload. */
export function TaskCount() {
  const { server, idx } = useApp()
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!server) return
    let live = true
    tasksOnServer('mine').then(r => { if (live) setN(r.counts.mine) }, () => undefined)
    return () => { live = false }
  }, [server, idx.data])
  return n ? <span className="menu-n" data-testid="tnav-approvals-n" aria-hidden>{n}</span> : null
}
