/* Per-person settings (20 Dec, from the ServiceDesk screens the user shared). On the server, a person's display choices,
   list columns and their order, saved report views and dashboards are kept with their login (GET and PUT /me/settings),
   so they follow them to any computer or phone, and two people on one computer no longer share them. The browser keeps
   its own copy as before, which the offline demo goes on using and which covers the moment before the server answers. */
import { useSyncExternalStore } from 'react'
import { SERVER, api } from './server'

let cache: Record<string, unknown> | null = null
let owner: string | null = null
/** Set once the screens have taken this person's settings in; until then nothing is sent back. */
let ready = false
const subs = new Set<() => void>()
const emit = () => subs.forEach(f => f())
const timers = new Map<string, ReturnType<typeof setTimeout>>()
/** Changes made in the moment between sign-in and the settings arriving: kept, and sent once they have arrived. */
const early = new Map<string, unknown>()

/** A setting name the server takes: a word, then optionally a dot and a list's id (cut to 60 letters). */
export const settingKey = (name: string, id?: string) => {
  const part = (s: string, n: number) => s.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+/, '').slice(0, n) || 'x'
  const head = part(name, 31).replace(/^[^a-z]+/, '') || 'x'
  return id === undefined ? head : `${head}.${part(id, 60)}`
}

/** Loads this person's settings after sign-in. On failure they start from the browser's copy, as before. */
export async function loadUserSettings(userId: string): Promise<Record<string, unknown>> {
  if (!SERVER) return {}
  ready = false
  try { cache = await api<Record<string, unknown>>('GET', '/me/settings') } catch { cache = {} }
  owner = userId
  return cache
}
/** At sign-out: nothing of this person stays in memory for the next one. */
export function forgetUserSettings() {
  for (const t of timers.values()) clearTimeout(t)
  timers.clear(); early.clear(); cache = null; owner = null; ready = false; emit()
}
export const userSettingsOwner = () => (ready ? owner : null)
/** The screens have applied what was loaded: from now on a change is kept, and the lists read their columns from it. */
export function userSettingsApplied() {
  if (!cache) return
  ready = true
  const due = [...early]; early.clear()
  for (const [k, v] of due) saveUserSetting(k, v)
  emit()
}
export function userSetting<T>(key: string): T | undefined { return cache?.[key] as T | undefined }

/** Keeps a setting for this person (a short pause first, so a run of clicks sends one save). Null takes it away. */
export function saveUserSetting(key: string, value: unknown) {
  if (!SERVER) return
  if (!ready) { early.set(key, value); return }
  if (!cache) return
  if (JSON.stringify(cache[key] ?? null) === JSON.stringify(value ?? null)) return
  cache = { ...cache, [key]: value ?? undefined }
  if (value == null) delete cache[key]
  emit()
  const prev = timers.get(key); if (prev) clearTimeout(prev)
  timers.set(key, setTimeout(() => {
    timers.delete(key)
    // a lost save only means the choice stays in this browser until the next change; it is never worth an error message
    void api('PUT', `/me/settings/${key}`, { json: JSON.stringify(value ?? null) }).catch(() => {})
  }, 300))
}
/** A save still waiting when the page closes or reloads goes out anyway (the browser keeps it alive past the page). */
function sendWaiting() {
  if (!timers.size) return
  for (const k of [...timers.keys()]) {
    clearTimeout(timers.get(k)!); timers.delete(k)
    try { void fetch(`/api/me/settings/${k}`, { method: 'PUT', credentials: 'same-origin', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ json: JSON.stringify(cache?.[k] ?? null) }) }).catch(() => {}) } catch { /* the page is going */ }
  }
}
if (typeof window !== 'undefined') { window.addEventListener('pagehide', sendWaiting); window.addEventListener('beforeunload', sendWaiting) }
/** Sends any waiting save at once (before a sign-out or a page change that should not lose it). */
export async function flushUserSettings() {
  const due = [...timers.keys()].map(k => [k, cache?.[k] ?? null] as const)
  for (const [k] of due) { clearTimeout(timers.get(k)!); timers.delete(k) }
  for (const [k, v] of due) await api('PUT', `/me/settings/${k}`, { json: JSON.stringify(v) }).catch(() => {})
}

const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
/** Re-renders when this person's settings arrive or change. */
export function useUserSettings(): Record<string, unknown> | null { return useSyncExternalStore(subscribe, () => (ready ? cache : null), () => null) }

/** The display choices kept per person: menu style, folded menu, Presentation mode, dark mode, look, table spacing,
 *  text size and font. Language stays with the browser (it is chosen on the sign-in screen, before anyone is known). */
export const DISPLAY_KEYS = ['navLayout', 'sidebarCollapsed', 'presentation', 'dark', 'look', 'density', 'textSize', 'font'] as const
export type DisplayPrefs = Partial<Record<(typeof DISPLAY_KEYS)[number], unknown>>
export function pickDisplay(p: Record<string, unknown>): DisplayPrefs {
  const out: DisplayPrefs = {}
  for (const k of DISPLAY_KEYS) if (p[k] !== undefined) out[k] = p[k]
  return out
}
