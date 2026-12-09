/* Export for the MIS screens: Excel, CSV and HTML are built from the screen's full filtered result (every row, not
   only the page of the table on screen), with the period, filters, units and definitions; PDF prints the page. */
import { useMemo, useRef, useLayoutEffect } from 'react'
import { useExportActions, usePageExport, type ExportHandlers } from '../../lib/exportActions'
import type { ShareReport } from '../../lib/share'
import { fmtDate, today } from '../../lib/util'

export function useMisExport({ read, allow, onBar, testid }: { read: (() => ShareReport) | null; allow: boolean; onBar: boolean; testid?: string }) {
  const latest = useRef(read)
  useLayoutEffect(() => { latest.current = read })
  const fallback: ShareReport = { title: '', subtitle: '', company: '', tables: [] }
  // every file says what it covers: the period, branch, filters and units go in with the figures, also in CSV
  const full = (): ShareReport => {
    const r = latest.current?.() ?? fallback
    if (!r.tables.length) return r
    const scope = r.subtitle.split(' · ').filter(Boolean)
    return { ...r, tables: [...r.tables, { caption: 'About this report', header: ['Item', 'Value'], rows: [{ cells: ['Report', r.title] }, { cells: ['Company', r.company] }, ...scope.map((x, i) => ({ cells: [i === 0 ? 'Period' : 'Scope', x] })), { cells: ['Exported', fmtDate(today())] }] }] }
  }
  const run = useExportActions(full)
  const own: ExportHandlers = useMemo(() => ({ excel: () => run('excel'), csv: () => run('csv'), html: () => run('html') }), []) // eslint-disable-line react-hooks/exhaustive-deps
  return usePageExport({ own, allow, read: full, onBar, testid })
}
