import { useCallback, useMemo } from 'react'
import { useApp, moduleById } from '../lib/store'
import { masterOf } from '../lib/masters'
import type { ModuleId } from '../lib/types'
import { companyHidesModule, companyHidesPage, editionOf, industriesOf, type EditionId } from '../lib/industry'
import { WORKFLOWS, type Workflow } from '../lib/help/workflows'

const RANK: Record<EditionId, number> = { starter: 0, business: 1, enterprise: 2 }
export const labelOf = (key: string) => { const [m, p] = key.split(':'); const mod = moduleById(m as ModuleId); return { mod: mod.label, page: mod.pages.find(x => x.id === p)?.label ?? masterOf(m as ModuleId, p)?.label ?? p } }

/** Which workflows and screens apply to this company: its industries, its edition and the screens it has switched on. */
export function useHelpScope(everything = false) {
  const { data, allPagesOf, shown } = useApp()
  const inds = industriesOf(data.company), ed = editionOf(data.company)
  return useMemo(() => {
    const screenOn = (key: string) => { if (everything) return true; const [m, p] = key.split(':') as [ModuleId, string]; return (m === 'reports' || m === 'settings' || shown(m)) && (allPagesOf(m).some(x => x.id === p) || !!masterOf(m, p)) }
    const flowOn = (w: Workflow) => everything || ((!w.industries || w.industries.some(i => inds.includes(i))) && (!w.minEdition || RANK[ed] >= RANK[w.minEdition]) && w.steps.some(s => screenOn(s.screen)))
    return { screenOn, flowOn, flows: WORKFLOWS.filter(flowOn) }
  }, [everything, inds, ed, allPagesOf, shown])
}

/** Can this person open the screen (its module on for the role, the page not hidden from it)? */
export function useOpens() {
  const { pagesOf, shown } = useApp()
  return useCallback((key: string) => { const [m, p] = key.split(':') as [ModuleId, string]; return (m === 'reports' || m === 'settings' || shown(m)) && pagesOf(m).some(x => x.id === p) }, [pagesOf, shown])
}

const SERVER = import.meta.env?.VITE_SERVER === '1'
/** Is the screen part of this company's app, for whichever role? So a question about a colleague's work can be told whose it
 *  is. The Owner, and the offline demo, know only what they open. */
export function useCompanyScreens() {
  const { data, role } = useApp()
  const { screenOn } = useHelpScope()
  const co = data.company, own = !SERVER || role.id === 'owner'
  return useCallback((key: string) => {
    if (own || screenOn(key)) return screenOn(key)
    const [m, p] = key.split(':') as [ModuleId, string]
    return !companyHidesModule(co, m) && !companyHidesPage(co, m, p) && moduleById(m).pages.some(x => x.id === p)
  }, [co, own, screenOn])
}
