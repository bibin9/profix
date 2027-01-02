/* CRM Settings › Message templates (CRM stage 3): the wording people start from, and how campaigns are sent. */
import { richFormat } from '../../lib/richText'
import { RichView } from '../../components/RichText'
import { useState } from 'react'
import { Download, Pencil, Plus, Save } from 'lucide-react'
import { useApp } from '../../lib/store'
import { t as tr, tf } from '../../lib/i18n'
import { sendingRulesOnServer, templatesFromMetaOnServer, templatesOnServer, TPL_KIND, useServerRead, type MsgTemplate } from '../../lib/crmMessages'
import { TemplatePop } from '../../components/MessageTemplate'
import { Badge, Btn, EmptyState, Field, Section } from '../../components/ui'

export function MessageTemplates() {
  const { serverAct, busy } = useApp(), { data: d, error, reload } = useServerRead(templatesOnServer, 'templates')
  const [pop, setPop] = useState<Partial<MsgTemplate> | null>(null), [rate, setRate] = useState<string | null>(null)
  if (!d) return <p className="small muted">{error || tr('Loading…')}</p>
  const n = Number(rate ?? d.perMinute), bad = !Number.isInteger(n) || n < 1 || n > 600
  const rules = async (b: { perMinute: number; managersOnly: boolean }) => { if (await serverAct(() => sendingRulesOnServer(b), 'Saved.') !== undefined) { setRate(null); await reload() } }
  const fromMeta = async () => { await serverAct(templatesFromMetaOnServer, r => `${tf('{a} added, {b} already here.', { a: r.added, b: r.updated })}${r.skipped ? ` ${tf('{n} left out: they need a picture, a file or a link PROfixs cannot fill in.', { n: r.skipped })}` : ''}`); await reload() }
  return <>
    <Section title="Message templates" actions={<>{d.whatsapp && <Btn size="sm" icon={<Download size={14} />} disabled={busy} onClick={() => void fromMeta()} data-testid="tpl-meta">Bring in from Meta</Btn>}<Btn size="sm" icon={<Plus size={14} />} onClick={() => setPop({})} data-testid="tpl-new">New template</Btn></>}>
      <p className="small muted">{tr('The wording your team starts from when they write to a lead or a customer, and in campaigns. The email that goes with a quotation or an invoice is set in Settings › Email Sending.')}</p>
      {!d.rows.length ? <EmptyState title="No message templates yet">{tr('Add the first one, such as a thank you after a visit.')}</EmptyState>
        : <div className="table-wrap"><table className="dt" data-testid="tpl-table"><thead><tr><th>{tr('Name')}</th><th>{tr('Channel')}</th><th>{tr('Message')}</th><th>{tr('In use')}</th><th aria-label={tr('Edit')} /></tr></thead>
          <tbody>{d.rows.map(t => <tr key={t.id} data-testid={`tpl-row-${t.name}`}><td><b>{t.name}</b>{t.waName && <div className="small muted">{t.waName} · {t.waLang}</div>}{t.kind && <div className="small">{tr(TPL_KIND[t.kind])}{t.docFile ? ` · ${tr('with the PDF')}` : ''}</div>}</td><td>{tr(t.channel)}</td><td className="msg-cell">{t.subject && <b>{t.subject}<br /></b>}<RichView text={t.body} format={richFormat(t.channel)} /></td>
            <td>{t.active ? <Badge tone="green">{tr('Yes')}</Badge> : <Badge>{tr('No')}</Badge>}</td><td className="row-save"><Btn size="sm" icon={<Pencil size={14} />} aria-label={`${tr('Edit')} ${t.name}`} onClick={() => setPop(t)} data-testid={`tpl-edit-${t.name}`}>Edit</Btn></td></tr>)}</tbody></table></div>}
    </Section>
    <Section title="Sending campaigns">
      <div className="inline-form">
        <Field label="Messages a minute" hint={bad ? <span role="alert" className="neg">{tr('Enter 1 to 600 messages.')}</span> : tr('Mail providers refuse too many at once. 20 suits most.')}><input type="number" min={1} max={600} value={rate ?? d.perMinute} onChange={e => setRate(e.target.value)} data-testid="send-rate" /></Field>
        {rate !== null && rate !== String(d.perMinute) && <Btn size="sm" variant="primary" icon={<Save size={14} />} disabled={busy || bad} onClick={() => void rules({ perMinute: n, managersOnly: d.managersOnly })} data-testid="send-rate-save">Save</Btn>}
      </div>
      <label className="check"><input type="checkbox" checked={d.managersOnly} disabled={busy} onChange={e => void rules({ perMinute: d.perMinute, managersOnly: e.target.checked })} data-testid="send-managers" /> {tr('Only a sales manager sends campaigns; others can prepare them')}</label>
    </Section>
    {pop && <TemplatePop first={pop} onClose={() => setPop(null)} onSaved={() => { setPop(null); void reload() }} />}
  </>
}
