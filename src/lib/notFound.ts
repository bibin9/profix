import { useEffect, useSyncExternalStore } from 'react'

/** Whether the screen on show is "Page not found" (UAT check 11 Dec: a wrong link lit up Reports in the menu, which
 *  told the user they were in Reports). The not-found screen marks itself while it is on show; the menu reads the mark
 *  and lights up no tab. */
let shown = false
const subs = new Set<() => void>()
const set = (v: boolean) => { if (shown !== v) { shown = v; subs.forEach(f => f()) } }
export const useNotFoundShown = () => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, () => shown, () => false)
/** Put inside the not-found screen. */
export function MarkNotFound() {
  useEffect(() => { set(true); return () => set(false) }, [])
  return null
}

/* ---------- round 8: a wrong address offers the screens it most likely meant ---------- */

/** One screen the app can open, as the not-found page lists it. text: every word it can be found by (its name, its address
 *  and its menu), in English and, when the screen is in Arabic, the Arabic name too. */
export interface ScreenRef { module: string; page: string; label: string; area: string; text: string }

/** The words of an address or a search: "#/sales/invoce" → ["sales", "invoce"]. Plural "s" and "es" are dropped so that
 *  "item" finds Items and "bills" finds Bill. */
export function screenWords(s: string): string[] {
  return s.toLowerCase().replace(/^#\/?/, '').split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 1).map(stem)
}
function stem(w: string): string {
  if (/[^a-z]/.test(w) || w.length < 4) return w
  if (w.endsWith('ies')) return w.slice(0, -3) + 'y'
  if (/(ses|xes|ches|shes)$/.test(w)) return w.slice(0, -2)
  return w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w
}
/** How many single-letter changes turn a into b. */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return prev[b.length]!
}
/** How well one typed word matches one word of a screen: 3 the same, 2.5 one starts the other, 2 one holds the other,
 *  1.8 the same first letters, up to 1.5 for a near miss (a typo: "invoce" for "invoice"), 0 otherwise. */
function wordScore(w: string, s: string): number {
  if (w === s) return 3
  if (w.length >= 3 && s.length >= 3 && (s.startsWith(w) || w.startsWith(s))) return 2.5
  if (w.length >= 4 && s.includes(w)) return 2
  // the same start ("quote" and "quotation")
  let k = 0
  while (k < w.length && k < s.length && w[k] === s[k]) k++
  if (k >= 4 && k >= 0.6 * Math.min(w.length, s.length)) return 1.8
  if (w.length < 4 || s.length < 3) return 0
  const r = 1 - editDistance(w, s) / Math.max(w.length, s.length)
  return r >= 0.7 ? 1.5 * r : 0
}

/**
 * The screens an address (or what was typed in the finder) most likely meant, best first. Each typed word scores its best
 * match among the screen's words; in an address, a first part that names a module (#/sales/…) counts for the screens of
 * that module, so a wrong page under Sales suggests Sales screens. A screen whose name is mostly other words ranks a little lower, so "item"
 * puts Items before Item Variants. Only screens with some match are returned.
 */
export function suggestScreens(typed: string, screens: readonly ScreenRef[], max = 5): ScreenRef[] {
  const words = screenWords(typed)
  // in an address (#/sales/…) a first part that is a module says where to look, not what the screen is called
  const part = typed.startsWith('#') ? typed.replace(/^#\/?/, '').split('/')[0]!.toLowerCase() : ''
  const mod = part && words.length > 1 && screens.some(s => s.module === part) ? (words.shift(), part) : undefined
  if (!words.length) return []
  const scored = screens.map((s, i) => {
    const own = screenWords(s.text)
    const name = screenWords(s.label)
    let score = 0, named = 0
    for (const w of words) {
      const best = Math.max(0, ...own.map(x => wordScore(w, x)))
      score += best
      if (name.some(x => wordScore(w, x) > 0)) named++
    }
    const extra = Math.max(0, name.length - named)
    // the address of the screen itself (#/inventory/stock for "stock") a little ahead of a name that only holds the word
    const own2 = screenWords(s.page)
    const near = score > 0 ? score / (1 + 0.15 * extra) + (own2.length === 1 && words.includes(own2[0]!) ? 0.8 : words.some(w => own2.includes(w)) ? 0.3 : 0) : 0
    // a screen of the module the address names comes first, and stands in when no screen there is close (#/sales/xyz)
    return { s, i, score: mod && s.module === mod ? near + 0.6 : near }
  }).filter(x => x.score > 0)
  scored.sort((a, b) => b.score - a.score || a.s.label.length - b.s.label.length || a.i - b.i)
  const seen = new Set<string>()
  const out: ScreenRef[] = []
  for (const x of scored) {
    const k = `${x.s.module}/${x.s.page}`
    if (seen.has(k)) continue
    seen.add(k); out.push(x.s)
    if (out.length >= max) break
  }
  return out
}

/**
 * True when the address bar asks for something that is not a screen at all (#/item, #/xyz): its first part is neither a
 * module, nor a one-word address that stands for a screen (#/items), nor one the app keeps for itself. The app used to
 * open the landing page for these with no word of why; it now shows Page not found with the likely screens. An empty
 * address (#/, no hash) and the old #/home link still open the landing page as before.
 */
export function isWrongAddress(hash: string, isModule: (m: string) => boolean, isAlias: (m: string) => boolean): boolean {
  const h = hash.replace(/^#\/?/, '')
  if (!h) return false
  const first = h.split(/[/?]/)[0] ?? ''
  if (!first || KEPT_ADDRESSES.has(first)) return false
  return !isModule(first) && !(!h.slice(first.length).replace(/^\//, '') && isAlias(first))
}
/** The modules whose screens are listed one by one in App. A page they do not have used to open the last one in that list
 *  (Company Profile, the Dashboard, All Masters or All Transactions) with no word of why; the other modules already say
 *  Page not found by themselves (UAT 24 Dec). */
const LISTED_MODULES = new Set(['reports', 'settings', 'masters', 'transactions'])
/** True when an address names one of those modules and a page it does not have (#/settings/no-such-page). No page at all
 *  opens the module as before. `isPage` knows the module's own screens and `isAlias` the addresses that lead elsewhere. */
export function isWrongPage(module: string, page: string | undefined, isPage: (m: string, p: string) => boolean, isAlias: (m: string, p: string) => boolean): boolean {
  return !!page && LISTED_MODULES.has(module) && !isPage(module, page) && !isAlias(module, page)
}
/** Addresses that are not screens but are used on purpose: the platform console and the old landing link. */
const KEPT_ADDRESSES = new Set(['admin', 'home', 'main'])
