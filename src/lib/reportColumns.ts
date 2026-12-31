/* The columns a person leaves out of a report's page, kept per report: with their login on the server, and in this browser. */
import { useState } from 'react'
import { ls } from './tenants'
import { NO_CHOICE, type ColumnChoice } from './reportFit'
import { saveUserSetting, settingKey, userSetting } from './userSettings'

/** A report's name in any language as a short key. */
const keyOf = (title: string) => { let h = 5381; for (const c of title) h = (h * 33 + c.codePointAt(0)!) >>> 0; return settingKey('papercols', `r${h.toString(36)}`) }
const isChoice = (v: unknown): v is ColumnChoice => !!v && Array.isArray((v as ColumnChoice).off) && Array.isArray((v as ColumnChoice).on)
export function columnChoice(title: string): ColumnChoice {
  const k = keyOf(title), mine = userSetting<unknown>(k)
  if (isChoice(mine)) return mine
  try { const v: unknown = JSON.parse(ls.get(`profix.${k}`) ?? 'null'); if (isChoice(v)) return v } catch { /* private mode */ }
  return NO_CHOICE
}
export function useColumnChoice(title: string) {
  const [c, set] = useState(() => columnChoice(title))
  return [c, (v: ColumnChoice) => {
    set(v)
    const none = !v.off.length && !v.on.length, k = keyOf(title)
    try { if (none) ls.remove(`profix.${k}`); else ls.set(`profix.${k}`, JSON.stringify(v)) } catch { /* private mode */ }
    saveUserSetting(k, none ? null : v)
  }] as const
}
