/* Which reports of the catalogue this user may open: one rule for the Report Library and the Report Explorer. */
import { useApp } from '../../lib/store'
import type { ModuleId } from '../../lib/types'
import { presetOpens } from '../reportBuilder'
import { misView, type HubEntry } from './catalog'

export function useReportAccess() {
  const { can, available, allPagesOf, idx } = useApp()
  const ok = (m: ModuleId) => available(m) && can(m, 'view')
  const financeOk = available('finance') && can('finance', 'view')
  /** Whether this user may open the entry; a report they may not open is not listed at all. */
  const allowed = (e: HubEntry) => {
    const tg = e.target
    if ('mis' in tg) { const v = misView(tg.mis); return (ok('sales') || financeOk) && (!v?.finance || financeOk) }
    if ('page' in tg) {
      const [m, p] = tg.page
      if (m === 'reports' && p === 'mis') return financeOk
      if (m === 'reports' && p === 'profitability') return ok('sales') || financeOk
      return (m === 'reports' || ok(m)) && allPagesOf(m).some(x => x.id === p) && ok(e.module)
    }
    return ok(e.module) && presetOpens(tg, ok, idx.data)
  }
  return { ok, allowed }
}
