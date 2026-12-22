import { useState } from 'react'

/**
 * Which tab a list opens on (UAT review 11 Dec: Enquiries opened on Open with nothing in it while All had records, so the
 * list looked empty). The default tab when it has records; otherwise the first tab, in the order shown, that has some;
 * the default again when every tab is empty (the list's own empty state then explains it).
 */
export function startTab<T extends string>(initial: T, tabs: readonly T[], count: (tab: T) => number): T {
  if (count(initial) > 0) return initial
  return tabs.find(t => t !== initial && count(t) > 0) ?? initial
}

/**
 * A list's tab, starting as startTab() says. The choice is made once, when the list first has records (server lists load
 * after the first paint), so the tab does not jump while someone works on the list. A tab the user picks (a tab button or
 * a KPI that sets one) is always kept.
 */
export function useStartTab<T extends string>(initial: T, tabs: readonly T[], count: (tab: T) => number, remember?: string): readonly [T, (tab: T) => void] {
  // round 8: a list given a key keeps the tab the user last picked, for this browser tab (sessionStorage)
  const [picked, setPickedState] = useState<T | null>(() => rememberedTab(remember, tabs))
  const [auto, setAuto] = useState<T | null>(null)
  if (picked === null && auto === null && tabs.some(t => count(t) > 0)) setAuto(startTab(initial, tabs, count))
  const setPicked = (tab: T) => { setPickedState(tab); if (remember) try { sessionStorage.setItem(remember, tab) } catch { /* private mode */ } }
  return [picked ?? auto ?? initial, setPicked] as const
}
/** Where the Purchase Bills list is told which tab to open on. */
export const BILLS_TAB_KEY = 'profix.next.bills'
/** 22 Dec: a figure on another screen opens a list on the tab it counts (overdue payables: the Overdue tab), that one time. */
export function openTabNext(key: string, tab: string) { nextTab = { key, tab, at: Date.now() } }
let nextTab: { key: string; tab: string; at: number } | null = null
/** The tab asked for by openTabNext in the last few seconds, for the list's first draw. */
export function askedTab<T extends string>(key: string, tabs: readonly T[], now = Date.now()): T | null {
  return nextTab && nextTab.key === key && now - nextTab.at < 5000 && (tabs as readonly string[]).includes(nextTab.tab) ? nextTab.tab as T : null
}
/** The list has drawn on it: the next visit opens as usual. */
export function clearAskedTab(key: string) { if (nextTab?.key === key) nextTab = null }

/** The tab a list remembered, when it is still one of its tabs. */
export function rememberedTab<T extends string>(key: string | undefined, tabs: readonly T[]): T | null {
  if (!key || typeof sessionStorage === 'undefined') return null
  try { const v = sessionStorage.getItem(key); return v && (tabs as readonly string[]).includes(v) ? v as T : null } catch { return null }
}

/**
 * The tab that needs action first (round 8: Quotations opened on Accepted, which needs nothing): the first of the action
 * tabs, in their order, that has records; else All, so every record shows.
 */
export function actionTab<T extends string>(actionTabs: readonly T[], count: (tab: T) => number, all: T): T {
  return actionTabs.find(t => count(t) > 0) ?? all
}
/** Quotations: a draft to finish, then one awaiting approval, then one sent and waiting for the customer. */
export const QUOTE_ACTION_TABS = ['Draft', 'Awaiting approval', 'Ready to send', 'Sent'] as const
/** Where the Quotations list keeps its last tab. */
export const QUOTE_TAB_KEY = 'profix.tab.quotations'

/** The tab that shows every record. */
export const ALL_TAB = 'All'
/** Quotations open on All when no quote needs action (UX review 11 Dec: the list opened on Accepted); see actionTab. */
export const QUOTE_START_TAB = ALL_TAB
/**
 * Whether a list should offer "Show all" (retest review 11 Dec): the chosen tab has no records and the list has an All tab
 * to go back to. A list with nothing at all shows its own first-use empty state instead (firstUse in ListPage).
 */
export function offerShowAll(value: string, options: readonly string[], rowsShown: number): boolean {
  return rowsShown === 0 && value !== ALL_TAB && options.includes(ALL_TAB)
}
