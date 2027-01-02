/* The report on a screen, read into tables for its page: every row, under the report's own name, with its period and filters. */
import { t } from '../../lib/i18n'
import { fmtDate, fmtRange } from '../../lib/util'
import { readReport, type ShareReport } from '../../lib/share'

export function readPage(root: HTMLElement, x: { name: string; /** the period and filters, where the screen says them itself */ said?: string; branch: string; company: string }): ShareReport {
  // a list shown 50 rows at a time gives every row, as when it prints
  window.dispatchEvent(new Event('beforeprint'))
  try {
    const tab = root.querySelector('.fs-tabs [aria-selected=true]')?.textContent?.trim()
    // a report in tabs is named with the tab it shows: Financial Statements · Trial Balance
    const name = [x.name, tab && tab !== t('All') && tab !== x.name ? tab : ''].filter(Boolean).join(' · ')
    const said = [...root.querySelectorAll('.print-header > div')].map(d => d.textContent?.trim() ?? '')
    // the report says its own period and filters where it keeps them; otherwise they are read off its dates
    let line = x.said || said.find(d => d && !/^Printed|prepared in PROfixs/i.test(d) && !d.includes('TRN ')) || ''
    line = line.replace(/^Filters: /, '').split(' · ').filter(d => d && d !== 'None' && !/^printed /i.test(d)).join(' · ').replace(/\b\d{4}-\d\d-\d\d\b/g, d => fmtDate(d))
    if (!line) {
      const d = [...root.querySelectorAll<HTMLInputElement>('input[type=date]')].filter(i => i.offsetParent && i.value).slice(0, 2).map(i => i.value)
      // what is picked in the lists above the report (a tax period, a customer), under each list's own name
      const picked = [...root.querySelectorAll<HTMLLabelElement>('.toolbar label')].flatMap(l => {
        if (l.matches('.rf-branch')) return []
        const s = l.querySelector('select'), name = l.querySelector('span')?.textContent?.trim()
        return s && (s.offsetParent || s.closest('.rf')) && name && s.value && s.value !== 'all' && s.selectedOptions[0] ? [`${name}: ${s.selectedOptions[0].textContent!.split(' · ')[0]!.trim()}`] : []
      })
      line = [d.length === 2 ? fmtRange(d[0]!, d[1]!) : d[0] ? fmtDate(d[0]) : '', ...picked, x.branch].filter(Boolean).join(' · ')
    }
    const r = readReport(root, name, line, x.company)
    return { ...r, tables: r.tables.map((tb, i) => i || r.tables.length > 1 ? tb : { ...tb, caption: name }) }
  } finally { window.dispatchEvent(new Event('afterprint')) }
}
