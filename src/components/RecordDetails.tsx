import type { ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { t } from '../lib/i18n'

/** Client feedback 16 Dec: on a saved transaction, its ledger entries (Finance posting) and its system information
 *  (History: who created, changed and approved it, and when) sit together in one section at the bottom, closed by
 *  default; the user opens it when needed. The same on every document. */
export function RecordDetails({ ledger = true, system = true, children }: { ledger?: boolean; system?: boolean; children: ReactNode }) {
  const title = ledger && system ? 'Ledger entries and system information' : ledger ? 'Ledger entries' : 'System information'
  const sub = ledger && system ? 'Finance posting, who made and changed it' : ledger ? 'Finance posting' : 'Who made and changed it'
  return <details className="record-details" data-testid="record-details">
    <summary data-testid="record-details-toggle"><ChevronRight size={15} aria-hidden className="rd-chev" /> {t(title)}
      <span className="muted small">{t(sub)}</span></summary>
    <div className="record-details-body">{children}</div>
  </details>
}
