/* What was sent on WhatsApp about a document before, and what became of it (server). */
import { t as tx, tf } from '../lib/i18n'
import { fmtDate } from '../lib/util'
import { showNumber } from '../lib/whatsapp'
import type { WaSent } from '../lib/crmMessages'
import { Badge } from './ui'

const TONE: Record<string, 'green' | 'teal' | 'blue' | 'amber' | 'red' | 'neutral'> = { read: 'green', delivered: 'teal', sent: 'blue', queued: 'amber', sending: 'amber', failed: 'red', stopped: 'red', opened: 'neutral' }
const WORD: Record<string, string> = { read: 'Read', delivered: 'Delivered', sent: 'Sent', queued: 'Waiting to go', sending: 'Sending…', failed: 'Not delivered', stopped: 'Stopped', opened: 'Opened in WhatsApp' }
export const WaServerStatus = ({ status }: { status: string }) => <Badge tone={TONE[status] ?? 'neutral'}>{tx(WORD[status] ?? status)}</Badge>
export const waWhen = (at: string) => `${fmtDate(at.slice(0, 10))} ${at.slice(11)}`
export function WaSentBefore({ rows }: { rows: WaSent[] }) {
  return <div className="wa-earlier" data-testid="wa-earlier"><b className="small">{tx('Sent before')}</b>
    <ul>{rows.slice(0, 4).map(m => <li key={m.id} className="small"><span className="muted">{waWhen(m.at)}</span> {tf('to {number}', { number: showNumber('+' + m.to) })}{m.by ? ` · ${m.by}` : ''} <WaServerStatus status={m.status} /></li>)}</ul></div>
}
