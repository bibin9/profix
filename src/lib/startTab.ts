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
export function useStartTab<T extends string>(initial: T, tabs: readonly T[], count: (tab: T) => number): readonly [T, (tab: T) => void] {
  const [picked, setPicked] = useState<T | null>(null)
  const [auto, setAuto] = useState<T | null>(null)
  if (picked === null && auto === null && tabs.some(t => count(t) > 0)) setAuto(startTab(initial, tabs, count))
  return [picked ?? auto ?? initial, setPicked] as const
}

/** The tab that shows every record. */
export const ALL_TAB = 'All'
/** Quotations open on All, so every quote shows first (UX review 11 Dec: the list opened on Accepted). */
export const QUOTE_START_TAB = ALL_TAB
/**
 * Whether a list should offer "Show all" (retest review 11 Dec): the chosen tab has no records and the list has an All tab
 * to go back to. A list with nothing at all shows its own first-use empty state instead (firstUse in ListPage).
 */
export function offerShowAll(value: string, options: readonly string[], rowsShown: number): boolean {
  return rowsShown === 0 && value !== ALL_TAB && options.includes(ALL_TAB)
}
