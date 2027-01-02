/* What a campaign still needs before it goes out, sending it now or on a day, and what became of each message (CRM stage 3a). */
import { useEffect, useState } from 'react'
import { CalendarClock, RotateCcw, Send, Square } from 'lucide-react'
import { useApp } from '../../lib/store'
import type { Campaign } from '../../lib/crm'
import { campaignDoOnServer, sendingOnServer, useServerRead, whyFailed } from '../../lib/crmMessages'
import { t as tr, tCount, tf } from '../../lib/i18n'
import { fmtDate, today } from '../../lib/util'
import { LeftOut } from '../../components/CampaignFields'
import { Btn, Field, Modal } from '../../components/ui'
import { DataTable } from '../../components/DataTable'

const when = (s: string) => `${fmtDate(s.slice(0, 10))} ${s.slice(11, 16)}`
export function CampaignSend({ c }: { c: Campaign }) {
  const { serverAct, busy } = useApp(), { data: s, error, reload } = useServerRead(() => sendingOnServer(c.id), `sending:${c.id}:${c.sentOn ?? ''}:${c.end}:${c.start}:${c.message.length}:${c.subject}:${c.templateId}:${JSON.stringify([c.segment, c.stages, c.cities, c.channel])}`)
  const [ask, setAsk] = useState<'send' | 'schedule' | 'stop' | null>(null), [at, setAt] = useState(''), [fails, setFails] = useState(false)
  const live = s?.state === 'sending' || s?.state === 'scheduled'
  useEffect(() => { if (!live) return; const t = setInterval(() => void reload(), s?.state === 'sending' ? 5000 : 30_000); return () => clearInterval(t) }, [live, s?.state, reload])
  if (!s) return error ? <p className="small neg" role="alert">{error}</p> : null
  if (s.state === 'none') return null
  if (s.state === 'before') return <p className="small muted" data-testid="cmp-before">{tr('This one was marked as sent before PROfixs sent campaigns itself, so nothing is known about its messages.')}</p>
  const act = async (step: 'send' | 'stop' | 'retry', body: object, ok: string) => { if (await serverAct(() => campaignDoOnServer(c.id, step, body), ok) !== undefined) { setAsk(null); await reload() } }
  const wa = c.channel === 'WhatsApp', n = s.reach ?? 0, who = tCount(n, 'person', 'people'), minutes = Math.ceil(n / (s.perMinute || 20))
  return <div className="cmp-send" data-testid="cmp-send-box">
    {s.state === 'ready' ? <>
      <p data-testid="cmp-ready">{tr('Will reach')} <b>{who}</b><LeftOut r={{ noConsent: s.noConsent ?? 0, optedOut: s.optedOut ?? 0, noAddress: s.noAddress ?? 0 }} /></p>
      {s.why.length > 0 && <ul className="cmp-why" data-testid="cmp-why">{s.why.map(w => <li key={w}>{tr(w)}</li>)}</ul>}
    </> : <>
      <p data-testid="cmp-state"><b>{s.state === 'scheduled' ? tf('Goes out on {day}', { day: when(s.next!) }) : s.state === 'sending' ? tr('Being sent') : tr('Sent')}</b>{s.wait ? <span className="neg small"> · {whyFailed(s.wait)} {s.next ? tf('Next try {time}.', { time: s.next.slice(11, 16) }) : ''}</span> : null}</p>
      <div className="cmp-funnel cmp-sent" data-testid="cmp-sending">{([['Waiting', s.waiting, 'waiting'], ['Sent', s.sent, 'sent'], ...(wa ? [['Delivered', s.delivered, 'delivered'], ['Read', s.read, 'read']] : []), ['Answered', s.replied, 'replied'], ['Failed', s.failed, 'failed'], ['Not sent', s.stopped, 'stopped'], ['Asked to stop', s.optedOut, 'out']] as [string, number | undefined, string][]).filter(([, v, id]) => !!v || ['sent', 'delivered', 'read', 'replied'].includes(id)).map(([k, v, id]) => <div key={k} data-testid={`cmp-n-${id}`}><small>{tr(k)}</small><b>{v ?? 0}</b></div>)}</div>
      <p className="small muted">{tr(wa ? 'WhatsApp tells PROfixs when a message is delivered and read.' : 'Sent means your mail server took it. Email does not tell whether it was read; an address that does not exist may come back to your mailbox later.')}</p>
      {!!s.failures?.length && <p><button type="button" className="link small" aria-expanded={fails} onClick={() => setFails(!fails)} data-testid="cmp-fails">{tf('Who did not get it ({n})', { n: s.failures.length })}</button></p>}
      {fails && <DataTable compact rows={(s.failures ?? []).map((f, i) => ({ _id: String(i), ...f, error: whyFailed(f.error) }))} cols={[{ key: 'name', label: 'Name' }, { key: 'address', label: 'Address' }, { key: 'error', label: 'Reason' }]} />}
    </>}
    <div className="inline-form">
      {s.actions.includes('send') && <Btn variant="primary" icon={<Send size={15} />} disabled={busy} onClick={() => setAsk('send')} data-testid="cmp-send">{tf('Send to {who}', { who })}</Btn>}
      {s.actions.includes('schedule') && <Btn icon={<CalendarClock size={15} />} disabled={busy} onClick={() => { setAt(`${c.start > today() ? c.start : today()}T09:00`); setAsk('schedule') }} data-testid="cmp-schedule">Send later</Btn>}
      {s.actions.includes('stop') && <Btn icon={<Square size={15} />} disabled={busy} onClick={() => setAsk('stop')} data-testid="cmp-stop">Stop sending</Btn>}
      {s.actions.includes('retry') && <Btn icon={<RotateCcw size={15} />} disabled={busy} onClick={() => void act('retry', {}, 'Trying the failed ones again.')} data-testid="cmp-retry">Try the failed ones again</Btn>}
    </div>
    {ask && <Modal title={ask === 'send' ? 'Send the campaign now?' : ask === 'schedule' ? 'When should it go out?' : 'Stop sending?'} onClose={() => setAsk(null)} testid="cmp-ask" actions={<><Btn onClick={() => setAsk(null)}>Cancel</Btn>
      <Btn variant="primary" disabled={busy || (ask === 'schedule' && !at)} onClick={() => void (ask === 'stop' ? act('stop', {}, 'Stopped.') : act('send', ask === 'schedule' ? { at } : {}, ask === 'schedule' ? 'Scheduled.' : 'The campaign is going out.'))} data-testid="cmp-ask-yes">{ask === 'send' ? tr('Send now') : ask === 'schedule' ? tr('Schedule') : tr('Stop')}</Btn></>}>
      {ask === 'stop' ? <p>{tf('{n} messages have not left yet and will not be sent. Those that left cannot be called back.', { n: s.waiting ?? 0 })}</p> : <>
        <p>{tf('It goes to {who}. A message that has left cannot be called back.', { who })}{minutes > 1 ? ` ${tf('At {n} a minute it takes about {m} minutes.', { n: s.perMinute ?? 20, m: minutes })}` : ''}</p>
        {ask === 'schedule' && <Field label="Day and time" hint={tf('Between {a} and {b}', { a: fmtDate(c.start), b: fmtDate(c.end) })}><input type="datetime-local" value={at} min={`${c.start}T00:00`} max={`${c.end}T23:59`} onChange={e => setAt(e.target.value)} data-testid="cmp-at" /></Field>}</>}
    </Modal>}
  </div>
}
