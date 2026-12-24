/* The fields of a new campaign: on the Campaigns screen, and in the "+ New campaign" popup of a lead (CRM stage 1). */
import { useState } from 'react'
import { useApp } from '../lib/store'
import { useRun } from '../lib/useRun'
import { campaignOnServer } from '../lib/server'
import { CAMPAIGN_CHANNELS, audience, createCampaign, type CampaignChannel } from '../lib/crm'
import { addDays, today } from '../lib/util'
import { Btn, Drawer, Field } from './ui'
import { Actions } from '../drawers/common'

export interface CampaignDraft { name: string; channel: CampaignChannel; start: string; end: string; budget: string; stages: string[]; cities: string[]; message: string }
export const blankCampaign = (name = ''): CampaignDraft => ({ name, channel: 'Email', start: today(), end: addDays(today(), 14), budget: '', stages: ['Customer'], cities: [], message: '' })
const toggle = (arr: string[], v: string) => (arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v])
export function CampaignFields({ f, setF }: { f: CampaignDraft; setF: (f: CampaignDraft) => void }) {
  const d = useApp().idx.data
  const cities = [...new Set(d.customers.filter(c => !c.internal).map(c => c.city))]
  return <div className="form-grid" data-testid="cmp-form">
    <Field label="Name" wide><input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="e.g. Summer switchgear offer" data-testid="cmp-name" /></Field>
    <Field label="Channel"><select value={f.channel} onChange={e => setF({ ...f, channel: e.target.value as CampaignChannel })} data-testid="cmp-channel">{CAMPAIGN_CHANNELS.map(c => <option key={c}>{c}</option>)}</select></Field>
    <Field label="Starts"><input type="date" value={f.start} onChange={e => setF({ ...f, start: e.target.value })} /></Field>
    <Field label="Ends"><input type="date" value={f.end} onChange={e => setF({ ...f, end: e.target.value })} /></Field>
    <Field label="Budget (AED)"><input value={f.budget} onChange={e => setF({ ...f, budget: e.target.value })} inputMode="decimal" data-testid="cmp-budget" /></Field>
    <Field label="Customers in these stages" wide><span className="chips">{['Lead', 'Qualified', 'Customer', 'Inactive'].map(s => <label key={s} className="check"><input type="checkbox" checked={f.stages.includes(s)} onChange={() => setF({ ...f, stages: toggle(f.stages, s) })} /> {s}</label>)}</span></Field>
    <Field label="In these cities (none ticked = all)" wide><span className="chips">{cities.map(s => <label key={s} className="check"><input type="checkbox" checked={f.cities.includes(s)} onChange={() => setF({ ...f, cities: toggle(f.cities, s) })} /> {s}</label>)}</span></Field>
    <Field label="Message" wide><textarea value={f.message} onChange={e => setF({ ...f, message: e.target.value })} rows={3} placeholder="What you are offering, and how to reply" data-testid="cmp-message" /></Field>
    <Field label="Will reach">{audience(d, f).length} contacts who agreed to marketing</Field>
  </div>
}
/** Saves the campaign and gives back its id, or '' when it was refused. */
export function useSaveCampaign() {
  const { user } = useApp(), run = useRun()
  return async (f: CampaignDraft) => {
    let id = ''
    const b = { ...f, budget: Number(f.budget) || 0 }
    return await run(dd => { id = createCampaign(dd, b, user.id).id }, async () => { id = (await campaignOnServer(b)).id }, 'Campaign created.') ? id : ''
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
