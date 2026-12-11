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
