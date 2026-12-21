/* Corporate tax depth (report step 8, 21 Dec): the pack for the accountant as CSV, and the words the screen and the CSV
   share. The figures come from the server's pack (GET /corporate-tax/pack), so the popup and the CSV always agree. */
import { csvEscape } from './util'
import type { SCtCheck, SCtPack } from './server'

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const n = (v: string | null | undefined) => Number(v ?? 0)
export const CHECK_TEXT: Record<SCtCheck['code'], { name: string; over: string }> = {
  interest: { name: 'Net interest expense', over: 'Over AED 12,000,000: the interest limit (30% of EBITDA) may apply. Your accountant works it out.' },
  'rp-total': { name: 'Related-party transactions in all', over: 'Over AED 40,000,000: a Related Party Transactions schedule is needed with the return.' },
  'rp-category': { name: 'Largest related-party category', over: 'Over AED 4,000,000: this category is listed in the schedule.' },
  connected: { name: 'Largest payment to one connected person', over: 'Over AED 500,000: a Connected Persons schedule is needed with the return.' },
}
/** The pack's figures as CSV: the same lines the popup shows, whole dirhams, with the notice at the top. */
export function packCsv(p: SCtPack): string {
  const row = (...v: unknown[]) => v.map(csvEscape).join(',')
  const out = [row(p.notice), row('Company', p.company), row('Corporate Tax TRN', p.ctTrn || 'not entered'), row('Tax period', p.period.from, p.period.end), row('Return and payment due', p.due),
    row('Revenue for the period (AED)', p.revenue), row('Small Business Relief', p.sbr ? 'elected' : p.sbrEligible ? 'available, not elected' : 'not available'),
    row('Qualifying Free Zone Person', p.qfzp ? 'yes: tax not worked out by PROfix' : 'no'), row('Member of an MNE group', p.mneMember ? 'yes' : 'no'), row('Marked final', p.final ? `filed on ${p.final.on}` : 'no'), '',
    row('FTA field', 'Line', 'AED', 'Note'), ...p.lines.map(l => row(l.field, (l.sub ? '  ' : '') + l.label, l.amount ?? 'accountant', l.note ?? '')), '',
    row('Tax loss register', 'Period from', 'Period to', 'Brought forward', 'Incurred', 'Used', 'Carried forward', 'Small Business Relief'),
    ...p.register.map(r => row('', r.from, r.end, Math.round(n(r.bf)), Math.round(n(r.incurred)), Math.round(n(r.used)), Math.round(n(r.carried)), r.sbr ? 'yes' : 'no')), '',
    row('Check for the accountant', 'Amount (AED)', 'Threshold (AED)', 'Over'), ...p.checks.map(k => row(CHECK_TEXT[k.code].name, k.value == null ? 'not entered' : Math.round(n(k.value)), Math.round(n(k.threshold)), k.over == null ? '' : k.over ? 'yes' : 'no'))]
  return out.join('\n') + '\n'
}
