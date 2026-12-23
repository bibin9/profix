import { useEffect, useState } from 'react'
import { useApp } from '../lib/store'
import { tasksOnServer, todosOnServer } from '../lib/process'

/** How many approvals and tasks wait for this user, beside My Tasks in the menu. Read when the menu opens and when the books reload. */
export function TaskCount() {
  const { server, idx } = useApp()
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!server) return
    let live = true
    Promise.all([tasksOnServer('mine').then(r => r.counts.mine, () => 0), todosOnServer('open').then(r => r.open, () => 0)]).then(([a, b]) => { if (live) setN(a + b) }, () => undefined)
    return () => { live = false }
  }, [server, idx.data])
  return n ? <span className="menu-n" data-testid="tnav-approvals-n" aria-hidden>{n}</span> : null
}
