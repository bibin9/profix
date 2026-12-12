/* Round 5: after a new version goes live, a page that was already open still asks for the old screen files, which are
 * gone, and the app went blank. These helpers decide when to reload once to pick up the new version, and never more than
 * once in a short while, so a real fault cannot loop. */
export const RELOAD_KEY = 'profix:stale-reload'
const WINDOW_MS = 60_000

/** True when an error is a screen file that could not be loaded, which is what a new version going live causes. */
export function isStaleChunkError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err ?? '')
  return /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|ChunkLoadError|Loading chunk [\w-]+ failed/i.test(msg)
}

interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void }

/** True when a reload may be tried now; marks the try so a second failure within a minute shows the message instead. */
export function mayReloadOnce(store: KV | undefined, now = Date.now()): boolean {
  try {
    if (!store) return false
    const last = Number(store.getItem(RELOAD_KEY) ?? 0)
    if (last && now - last < WINDOW_MS) return false
    store.setItem(RELOAD_KEY, String(now))
    return true
  } catch { return false }
}

const session = (): KV | undefined => { try { return typeof sessionStorage === 'undefined' ? undefined : sessionStorage } catch { return undefined } }

/** Reloads the page once for a stale screen file. Returns true when a reload was started. */
export function reloadForNewVersion(): boolean {
  if (typeof location === 'undefined' || !mayReloadOnce(session())) return false
  location.reload()
  return true
}

/** Listens for Vite's own signal that a screen file failed to load, and reloads once instead of leaving a blank page. */
export function installStaleBuildReload(target: Pick<Window, 'addEventListener'> | undefined = typeof window === 'undefined' ? undefined : window) {
  target?.addEventListener('vite:preloadError', (e: Event) => { if (reloadForNewVersion()) e.preventDefault() })
}
