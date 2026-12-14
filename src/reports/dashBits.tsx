import { t as tr, tRole } from '../lib/i18n'
import { useApp, type Route } from '../lib/store'
import type { Filters } from '../lib/types'

/* The greeting and the report jump used by Home, kept apart from the dashboards so Home does not load the chart code
   before it needs it (redesign 9 Dec). RoleDash re-exports both, so every old import still works. */
export function Greeting() {
  const { user, role } = useApp()
  const h = new Date().getHours()
  const part = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
  return <div className="hello">{tr(part)}, <b>{user.name.split(' ')[0]}</b><span className="hello-role">{tRole(role.name)}</span></div>
}

export function useGoReport() {
  const { navigate, setReportState } = useApp()
  return (page: string, patch: Partial<Filters> = {}) => {
    setReportState(page, s => ({ ...s, filters: { ...s.filters, segment: null, ...patch }, viewId: null }))
    navigate({ module: 'reports', page } as Route)
  }
}

