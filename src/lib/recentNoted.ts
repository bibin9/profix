/** Records whose panel loads them from the server itself (projects, service calls, return requests): the panel names
 *  them here once loaded, so Recent can list them (21 Dec). */
export const noted = new Map<string, { title: string; type: string }>()
export const notedKey = (s: { kind: string }) => `${s.kind}:${(s as { id?: string }).id ?? ''}`
/** Kinds whose record is not in the books on the server: a listed entry is kept, the panel says if it is gone. */
export const LOADS_ITSELF = new Set(['project', 'service', 'retreq'])
/** The event Recent listens to, to record a panel whose record has just been named. */
export const NOTED = 'profix-recent-noted'
export function noteRecent(kind: 'project' | 'service' | 'retreq', id: string, title: string, type: string) {
  const k = `${kind}:${id}`, was = noted.get(k)
  if (was?.title === title && was.type === type) return
  noted.set(k, { title, type })
  if (typeof window !== 'undefined') queueMicrotask(() => window.dispatchEvent(new Event(NOTED)))
}
