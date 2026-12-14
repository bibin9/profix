import { useState, useSyncExternalStore } from 'react'
import { createdSnapshot, listAfterCreate, markCreated, subscribeCreated } from '../lib/masterSave'
import { useApp } from '../lib/store'

/** Round 7: the row of a record just created from a master's New form, when this list holds it. The list puts it first
 *  and flashes it once (DataTable), so the user sees what they saved; it stays first while the list stays open. */
export function useJustCreated(rows: readonly { _id: string }[]): string | null {
  // the store forgets the record once it is no longer fresh (masterSave), so whatever it holds is fresh
  const c = useSyncExternalStore(subscribeCreated, createdSnapshot, createdSnapshot)
  const live = c && rows.some(r => r._id === c.id) ? c.id : null
  const [pin, setPin] = useState<string | null>(null)
  // kept while this list stays open, once the row has arrived (adjusted while rendering, not in an effect)
  if (live && live !== pin) setPin(live)
  return pin
}

/** Round 7: what a master's New form does once a new record is saved from its list (not "Save and add another", not a
 *  document's "+ New …"): the record is marked for its list, and the form closes onto that list. Opened from All Masters
 *  or a Masters group, it goes on to the master's own list. */
export function useMasterDone() {
  const { closeDrawer, navigate, route } = useApp()
  return (master: string, id: string) => {
    markCreated(id)
    const to = listAfterCreate(master, route)
    if (to) navigate(to); else closeDrawer()
  }
}
