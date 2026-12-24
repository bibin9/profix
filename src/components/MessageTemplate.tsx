/* A message template of the CRM: its form as a popup, on CRM Settings and from a campaign ("+ New template"). */
import { useState } from 'react'
import { useApp } from '../lib/store'
import { t as tr } from '../lib/i18n'
import { saveMsgTemplateOnServer, type MsgTemplate } from '../lib/crmMessages'
import { Btn, Field, Modal } from './ui'

export function TemplatePop({ first, onClose, onSaved }: { first: Partial<MsgTemplate>; onClose: () => void; onSaved: (t: MsgTemplate) => void }) {
  const { serverAct, busy } = useApp()
  const [t, setT] = useState({ name: '', channel: 'Email' as MsgTemplate['channel'], subject: '', body: '', waName: '', waLang: '', active: true, ...first })
  const wa = t.channel === 'WhatsApp', problem = !t.name.trim() ? tr('Name the template.') : !t.body.trim() ? tr('Write the message.') : wa && !!t.waName.trim() !== !!t.waLang.trim() ? tr('Enter both the name and the language Meta approved the template under.') : ''
  const save = async () => { const r = await serverAct(() => saveMsgTemplateOnServer({ ...t, waName: t.waName.trim(), waLang: t.waLang.trim() }), 'Template saved.'); if (r) onSaved(r) }
  return <Modal title={t.id ? 'Edit the message template' : 'New message template'} onClose={onClose} testid="tpl-form" actions={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" disabled={busy || !!problem} title={problem || undefined} onClick={() => void save()} data-testid="tpl-save">Save</Btn></>}>
    <div className="form-grid">
      <Field label="Name" required><input value={t.name} maxLength={120} onChange={e => setT({ ...t, name: e.target.value })} data-testid="tpl-name" /></Field>
      <Field label="Channel"><select value={t.channel} disabled={!!t.id || !!first.channel} onChange={e => setT({ ...t, channel: e.target.value as MsgTemplate['channel'] })} data-testid="tpl-channel"><option>Email</option><option>WhatsApp</option></select></Field>
      {!wa && <Field label="Subject" wide><input value={t.subject} maxLength={200} onChange={e => setT({ ...t, subject: e.target.value })} data-testid="tpl-subject" /></Field>}
      <Field label="Message" wide required hint={tr('{contact}, {party}, {company} and {user} are filled in for each person.')}><textarea rows={7} value={t.body} maxLength={4000} onChange={e => setT({ ...t, body: e.target.value })} data-testid="tpl-body" /></Field>
      {wa && <>
        <Field label="Name at Meta" hint={tr('Needed for campaigns and to write first. Leave empty for a text you only use in your own WhatsApp.')}><input value={t.waName} onChange={e => setT({ ...t, waName: e.target.value })} placeholder="summer_offer" data-testid="tpl-waname" /></Field>
        <Field label="Language at Meta" hint={tr('As Meta writes it, such as en, en_US or ar.')}><input value={t.waLang} onChange={e => setT({ ...t, waLang: e.target.value })} placeholder="en" data-testid="tpl-walang" /></Field></>}
      {t.id && <Field label="Can be chosen"><label className="check"><input type="checkbox" checked={t.active} onChange={e => setT({ ...t, active: e.target.checked })} data-testid="tpl-active" /> {tr('Offer it when someone writes')}</label></Field>}
    </div>
    {wa && t.waName && <p className="small muted">{tr('The wording must be the one Meta approved, with the fields in the same places. Bring in from Meta copies it for you.')}</p>}
  </Modal>
}
