/* The fields of a campaign: on the Campaigns screen, and in the "+ New campaign" popup of a lead (CRM stage 1). On the server it
   also has its subject, a message template and who it goes to beyond the stage and the city (CRM stage 3a). */
import { tAttr } from '../lib/i18n'
import { useEffect, useState } from 'react'
import { useApp } from '../lib/store'
import { useRun } from '../lib/useRun'
import { campaignOnServer } from '../lib/server'
import { CAMPAIGN_CHANNELS, LEAD_INDUSTRIES, audience, createCampaign, type Campaign, type CampaignChannel, type Segment } from '../lib/crm'
import { reachOnServer, templatesOnServer, useServerRead, type Reach } from '../lib/crmMessages'
import { addDays, today } from '../lib/util'
import { t as tr, tCount, tf } from '../lib/i18n'
import { convertRich, richFormat } from '../lib/richText'
import { RichText } from './RichText'
import { Btn, Drawer, Field } from './ui'
import { WrapSelect } from './MasterSelect'
import { ItemOptions } from './LazyOptions'
import { TemplatePop } from './MessageTemplate'
import { Actions } from '../drawers/common'

export interface CampaignDraft { id?: string; name: string; channel: CampaignChannel; start: string; end: string; budget: string; stages: string[]; cities: string[]; message: string; subject: string; templateId: string; segment: Segment }
export const blankCampaign = (name = ''): CampaignDraft => ({ name, channel: 'Email', start: today(), end: addDays(today(), 14), budget: '', stages: ['Customer'], cities: [], message: '', subject: '', templateId: '', segment: {} })
export const draftOfCampaign = (c: Campaign): CampaignDraft => ({ id: c.id, name: c.name, channel: c.channel, start: c.start, end: c.end, budget: c.budget ? String(c.budget) : '', stages: c.stages, cities: c.cities, message: c.message, subject: c.subject ?? '', templateId: c.templateId ?? '', segment: c.segment ?? {} })
const toggle = (arr: string[], v: string) => (arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v])
export const goesOut = (c: CampaignChannel) => c === 'Email' || c === 'WhatsApp'
const clean = (s: Segment): Segment => Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined && v !== '' && v !== false && !(Array.isArray(v) && !v.length)))

/** Those left out, so that a small number explains itself. */
export function LeftOut({ r }: { r: Pick<Reach, 'noConsent' | 'optedOut' | 'noAddress'> }) {
  const parts = [r.noConsent ? tf('{n} did not agree to marketing', { n: r.noConsent }) : '', r.optedOut ? tf('{n} asked us to stop', { n: r.optedOut }) : '', r.noAddress ? tf('{n} have no address for this channel', { n: r.noAddress }) : ''].filter(Boolean)
  return parts.length ? <span className="muted small" data-testid="cmp-left-out"> · {tr('Left out:')} {parts.join(', ')}</span> : null
}

/** sent: only the name, the dates and the budget can still change. */
export function CampaignFields({ f, setF, sent }: { f: CampaignDraft; setF: (f: CampaignDraft) => void; sent?: boolean }) {
  const { idx: { data: d }, server } = useApp()
  const cities = [...new Set(d.customers.filter(c => !c.internal).map(c => c.city))].filter(Boolean)
  const out = goesOut(f.channel), s = f.segment, seg = (x: Partial<Segment>) => setF({ ...f, segment: clean({ ...s, ...x }) })
  const narrowed = Object.keys(clean(s)).some(k => k !== 'leads'), [more, setMore] = useState(narrowed), [pop, setPop] = useState(false)
  const tpl = useServerRead(server && out && !sent ? templatesOnServer : null, `templates:${server && out && !sent}`), templates = tpl.data?.rows.filter(t => !t.kind && t.channel === f.channel && (t.active || t.id === f.templateId) && (f.channel === 'Email' || t.waName)) ?? []
  const ask = JSON.stringify({ channel: f.channel, stages: f.stages, cities: f.cities, segment: clean(s) }), [asked, setAsked] = useState(ask)
  useEffect(() => { const t = setTimeout(() => setAsked(ask), 400); return () => clearTimeout(t) }, [ask])
  const reach = useServerRead(server && out && !sent ? () => reachOnServer(JSON.parse(asked) as Parameters<typeof reachOnServer>[0]) : null, `reach:${server && out && !sent}:${asked}`)
  const pickTemplate = (id: string, list = templates) => { const t = list.find(x => x.id === id); setF({ ...f, templateId: id, ...(t ? { message: t.body, ...(t.subject ? { subject: t.subject } : {}) } : {}) }) }
  const types = [...new Set(d.customers.map(c => c.category).filter((x): x is NonNullable<typeof x> => !!x))].sort(), cats = [...new Set(d.items.map(i => i.category).filter(Boolean))].sort()
  const channel = (c: CampaignChannel) => setF({ ...f, channel: c, templateId: '', ...(f.templateId ? { message: '', subject: '' } : { message: convertRich(f.message, richFormat(f.channel), richFormat(c)) }) })
  return <div className="form-grid" data-testid="cmp-form">
    <Field label="Name" wide><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder={tAttr('e.g. Summer switchgear offer')} data-testid="cmp-name" /></Field>
    {!sent && <Field label="Channel"><select value={f.channel} onChange={e => channel(e.target.value as CampaignChannel)} data-testid="cmp-channel">{CAMPAIGN_CHANNELS.map(c => <option key={c}>{c}</option>)}</select></Field>}
    <Field label="Starts"><input type="date" value={f.start} onChange={e => setF({ ...f, start: e.target.value })} data-testid="cmp-start" /></Field>
    <Field label="Ends"><input type="date" value={f.end} onChange={e => setF({ ...f, end: e.target.value })} data-testid="cmp-end" /></Field>
    <Field label="Budget (AED)"><input value={f.budget} onChange={e => setF({ ...f, budget: e.target.value })} inputMode="decimal" data-testid="cmp-budget" /></Field>
    {!sent && <>
      <Field label="Customers in these stages" wide><span className="chips">{['Lead', 'Qualified', 'Customer', 'Inactive'].map(x => <label key={x} className="check"><input type="checkbox" checked={f.stages.includes(x)} onChange={() => setF({ ...f, stages: toggle(f.stages, x) })} /> {x}</label>)}</span></Field>
      <Field label="In these cities (none ticked = all)" wide><span className="chips">{cities.map(x => <label key={x} className="check"><input type="checkbox" checked={f.cities.includes(x)} onChange={() => setF({ ...f, cities: toggle(f.cities, x) })} /> {x}</label>)}</span></Field>
      {server && out && <Field label="Leads" wide><label className="check"><input type="checkbox" checked={!!s.leads} onChange={e => seg({ leads: e.target.checked, ...(e.target.checked ? {} : { industries: undefined }) })} data-testid="cmp-leads" /> {tr('Send it to open leads who agreed as well')}</label></Field>}
      {server && out && (more ? <>
        <Field label="Customer group"><select value={s.groupIds?.[0] ?? ''} onChange={e => seg({ groupIds: e.target.value ? [e.target.value] : undefined })} data-testid="cmp-group"><option value="">{tr('Every group')}</option>{(d.customerGroups ?? []).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
        <Field label="Business type"><select value={s.categories?.[0] ?? ''} onChange={e => seg({ categories: e.target.value ? [e.target.value] : undefined })} data-testid="cmp-type"><option value="">{tr('Every type')}</option>{types.map(x => <option key={x} value={x}>{x}</option>)}</select></Field>
        {s.leads && <Field label="Industry of the leads"><select value={s.industries?.[0] ?? ''} onChange={e => seg({ industries: e.target.value ? [e.target.value] : undefined })} data-testid="cmp-industry"><option value="">{tr('Every industry')}</option>{LEAD_INDUSTRIES.map(x => <option key={x} value={x}>{x}</option>)}</select></Field>}
        <Field label="Interested in the item" hint={tr('Bought it, was quoted it or has it on a deal')}><WrapSelect value={s.sku ?? ''} onChange={e => seg({ sku: e.target.value || undefined, itemCategory: undefined })} data-testid="cmp-sku" data-rec-kind="item"><option value="">{tr('Any item')}</option><ItemOptions items={d.items} value={s.sku ?? ''} /></WrapSelect></Field>
        <Field label="Interested in the category"><select value={s.itemCategory ?? ''} onChange={e => seg({ itemCategory: e.target.value || undefined, sku: undefined })} data-testid="cmp-cat"><option value="">{tr('Any category')}</option>{cats.map(x => <option key={x} value={x}>{x}</option>)}</select></Field>
        <Field label="Bought before"><select value={s.bought ?? ''} onChange={e => seg({ bought: (e.target.value || undefined) as Segment['bought'], days: e.target.value === 'within' || e.target.value === 'not-within' ? s.days ?? 90 : undefined })} data-testid="cmp-bought">
          <option value="">{tr('Does not matter')}</option><option value="within">{tr('Bought in the last … days')}</option><option value="not-within">{tr('Bought before, but not in the last … days')}</option><option value="never">{tr('Never bought')}</option></select></Field>
        {(s.bought === 'within' || s.bought === 'not-within') && <Field label="Days"><input type="number" min={1} max={3650} value={s.days ?? ''} onChange={e => seg({ days: Number(e.target.value) || undefined })} data-testid="cmp-days" /></Field>}
        <Field label="Bought at least (AED)" hint={tr('In the last 12 months, before VAT')}><input type="number" min={0} value={s.minSales ?? ''} onChange={e => seg({ minSales: Number(e.target.value) || undefined })} data-testid="cmp-min" /></Field>
      </> : <Field label="Narrow it down" wide><Btn size="sm" onClick={() => setMore(true)} data-testid="cmp-more">{tr('By group, type, product or past purchases')}</Btn></Field>)}
      {server && out && <Field label="Message template" wide hint={f.channel === 'WhatsApp' ? tr('WhatsApp takes only a template Meta has approved for a campaign.') : undefined}><span className="inline-form"><select value={f.templateId} onChange={e => pickTemplate(e.target.value)} data-testid="cmp-template"><option value="">{tr(f.channel === 'WhatsApp' ? 'Choose…' : 'None: I write it here')}</option>{templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
        {tpl.data?.canEdit && <Btn size="sm" onClick={() => setPop(true)} data-testid="cmp-template-new">{tr('+ New template')}</Btn>}</span></Field>}
      {server && f.channel === 'Email' && <Field label="Subject" wide><input value={f.subject} maxLength={200} onChange={e => setF({ ...f, subject: e.target.value })} placeholder={tr('What the customer sees first')} data-testid="cmp-subject" /></Field>}
      <Field label="Message" wide hint={server && f.channel === 'Email' ? tr('{contact}, {party}, {company} and {user} are filled in for each person. The way to stop offers is added at the end.') : undefined}><RichText key={richFormat(f.channel)} format={richFormat(f.channel)} value={f.message} readOnly={server && f.channel === 'WhatsApp'} onChange={message => setF({ ...f, message })} rows={server && out ? 6 : 3} placeholder={server && f.channel === 'WhatsApp' ? tr('The text of the template shows here.') : 'What you are offering, and how to reply'} data-testid="cmp-message" /></Field>
      {!(server && out) ? <Field label="Will reach">{audience(d, f).length} contacts who agreed to marketing</Field>
        : <Field label="Will reach" wide><span data-testid="cmp-reach">{reach.data ? <><b>{tCount(reach.data.reach, 'person', 'people')}</b><LeftOut r={reach.data} /></> : reach.error || '…'}</span></Field>}
    </>}
    {pop && <TemplatePop first={{ channel: f.channel as 'Email' | 'WhatsApp' }} onClose={() => setPop(false)} onSaved={t => { setPop(false); void tpl.reload(); pickTemplate(t.id, [t]) }} />}
  </div>
}
/** Saves the campaign and gives back its id, or '' when it was refused. */
export function useSaveCampaign() {
  const { user } = useApp(), run = useRun()
  return async (f: CampaignDraft) => {
    let id = f.id ?? ''
    const b = { ...f, budget: Number(f.budget) || 0, templateId: f.templateId || null, segment: clean(f.segment) }
    return await run(dd => { id = createCampaign(dd, { name: b.name, channel: b.channel, start: b.start, end: b.end, budget: b.budget, stages: b.stages, cities: b.cities, message: b.message }, user.id).id }, async () => { id = (await campaignOnServer(b)).id }, f.id ? 'Campaign saved.' : 'Campaign created.') ? id : ''
  }
}
export function CampaignForm({ pick, typed }: { pick?: string; typed?: string }) {
  const { busy, closeDrawer, setPicked } = useApp(), save = useSaveCampaign()
  const [f, setF] = useState(() => blankCampaign(typed?.trim()))
  return <Drawer quick={!!pick} big title="New campaign" subtitle="What brought the lead in: an exhibition, an email offer or a WhatsApp broadcast."
    footer={<Actions><Btn perm={['crm', 'create']} variant="primary" disabled={busy} onClick={() => void save(f).then(id => { if (id) { if (pick) setPicked(pick, id); closeDrawer() } })} data-testid="cmp-save">Create campaign</Btn></Actions>}>
    <CampaignFields f={f} setF={setF} />
  </Drawer>
}
