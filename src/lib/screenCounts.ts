import type { Data } from './types'

/** Lists the server does not send with the books (staff, leave, payroll, requests, pick lists …): their screens read them when
 *  opened, so the books hold none of them. Their number comes from GET /books/counts (PF8-012: Employees said 0 beside six people). */
export type CountedScreen = 'employees' | 'departments' | 'devices' | 'leave' | 'payroll' | 'settlement' | 'muster' | 'material-request' | 'rfq'
  | 'letter-of-credit' | 'trust-receipt' | 'package' | 'commissions' | 'pick-list' | 'quality' | 'timesheet'
const SERVER = import.meta.env?.VITE_SERVER === '1'

/** How many records a screen holds. On the server its own answer: none (no number shown, never a false 0) when it gave none. */
export const countOf = (screen: CountedScreen, demo: (d: Data) => number, server = SERVER) => (d: Data): number | undefined => server ? d.screenCounts?.[screen] : demo(d)
/** A screen that lists something other than its saved records (today's check-ins, the entry form for opening stock): no number on the server. */
export const demoCount = (demo: (d: Data) => number, server = SERVER) => (d: Data): number | undefined => server ? undefined : demo(d)
