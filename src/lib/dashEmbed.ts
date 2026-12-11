import { createContext } from 'react'
/** True when a role dashboard is shown inside Home (server build): no greeting, page title or KPI row of its own,
 *  since Home already has them (usability audit UX-015: Dashboard and My Dashboard folded into Home). */
export const DashEmbed = createContext(false)
/** True when Home already shows its own Needs attention list, so an embedded dashboard leaves out its copy
 *  (UX review 11 Dec, problem 9: one Needs attention list per page). */
export const HomeAttention = createContext(false)
