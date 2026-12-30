/* Settings › Smart Alerts & AI Ask (15 Dec). One place for both: which alerts are checked and their limits, and the AI
   Ask add-on (off by default): the company's own Anthropic API key, the model, the monthly token cap and what has been
   used. Only an administrator changes anything; the key is never shown again after it is saved. */
import { getLang, plainAttr, t, tAs, tAttr, tf } from '../lib/i18n'
import { useOnRefresh } from '../lib/useOnRefresh'
import '../components/smart-alerts.css'
import { useState } from 'react'
import { useLoadOnce } from '../lib/useLoadOnce'
import { Sparkles, BellRing, KeyRound, BarChart3 } from 'lucide-react'
import { useApp } from '../lib/store'
import { tCount } from '../lib/i18n'
import { PageHeader, Section, Btn, Badge, EmptyState } from '../components/ui'
import { DataTable } from '../components/DataTable'
import { AskUsage } from '../components/AskAnswer'
import { alertSettingsOnServer, saveAlertSettingsOnServer, aiSettingsOnServer, saveAiSettingsOnServer, aiUsageOnServer,
  type AlertSettings, type AlertRule, type AiSettings, type AiUsage } from '../lib/assistServer'

type Num = { k: string; label: string; min: number; max: number; unit: string }
const RULES: { id: AlertRule; label: string; hint: string; nums: Num[] }[] = [
  { id: 'overdueInvoices', label: 'Overdue customer invoices', hint: 'Open invoices past their due date. High when one is over 60 days late. Seen by Sales and Finance, for their branches.', nums: [] },
  { id: 'latePayers', label: 'Late payers', hint: 'Customers with an invoice more than this many days late, or this many overdue invoices.', nums: [{ k: 'days', label: 'Days late', min: 1, max: 365, unit: 'days' }, { k: 'count', label: 'Overdue invoices', min: 1, max: 50, unit: 'invoices' }] },
  { id: 'billsDue', label: 'Supplier bills due', hint: 'Bills overdue or falling due within this many days. Seen by Finance.', nums: [{ k: 'days', label: 'Due within', min: 1, max: 90, unit: 'days' }] },
  { id: 'shortStock', label: 'Short stock', hint: 'Items below their reorder level, or with more held for orders than is on hand, per store. Seen by stock users, for their branches.', nums: [] },
  { id: 'slowStock', label: 'Slow-moving stock', hint: 'Items in stock with nothing sold or issued for this many days. The value at cost shows only to those who may see cost.', nums: [{ k: 'days', label: 'No sale for', min: 14, max: 730, unit: 'days' }] },
  { id: 'unusualExpenses', label: 'Unusual expenses', hint: 'An expense account this month more than this % above its monthly average over the last three months, and at least this amount. Seen by Finance.', nums: [{ k: 'pct', label: 'Above normal by', min: 10, max: 1000, unit: '%' }, { k: 'minAmount', label: 'At least', min: 0, max: 100000000, unit: 'AED' }] },
  { id: 'lowMargin', label: 'Margin below the minimum', hint: 'Invoices in the last days whose margin on delivered stock is below this %. An item with no cost is left out, never counted as 100%. Seen by Finance.', nums: [{ k: 'pct', label: 'Minimum margin', min: 0, max: 95, unit: '%' }, { k: 'days', label: 'Look back', min: 1, max: 365, unit: 'days' }] },
  { id: 'cashFlow', label: 'Cash flow trend', hint: 'More cash out than in over the last days, or bank and cash plus customers due less bills due going below zero in the next days. Seen by Finance.', nums: [{ k: 'days', label: 'Window', min: 7, max: 90, unit: 'days' }] },
  { id: 'customerPrices', label: 'Customer prices ending', hint: 'Fixed customer prices whose last day is within this many days, unless a following price takes over. Seen by sales staff and Finance.', nums: [{ k: 'days', label: 'Ending within', min: 1, max: 90, unit: 'days' }] },
  { id: 'oldDrafts', label: 'Drafts not submitted', hint: 'Invoices, receipts, payments, bills, journals and stock entries saved as drafts and not submitted after this many days. Each person sees their own; the Owner sees all.', nums: [{ k: 'days', label: 'Older than', min: 1, max: 365, unit: 'days' }] },
  { id: 'licenceExpiry', label: 'Trade licences expiring', hint: 'Customers and suppliers whose trade licence has expired or ends within this many days. Seen by those who work with customers or suppliers.', nums: [{ k: 'days', label: 'Ending within', min: 1, max: 365, unit: 'days' }] },
  { id: 'staffDocs', label: 'Visas, Emirates IDs and passports expiring', hint: 'Employee documents that have expired or end within this many days. Seen by HR and the Owner, for their branches.', nums: [{ k: 'days', label: 'Ending within', min: 1, max: 365, unit: 'days' }] },
  { id: 'batchExpiry', label: 'Stock batches expiring', hint: 'Batches in stock that have expired or expire within this many days, per store. Seen by stock users, for their branches.', nums: [{ k: 'days', label: 'Expiring within', min: 1, max: 365, unit: 'days' }] },
  { id: 'quoteExpiry', label: 'Quotations expiring', hint: 'Quotations not ordered yet whose expiry date is within this many days. Seen by sales staff, for their branches.', nums: [{ k: 'days', label: 'Expiring within', min: 1, max: 90, unit: 'days' }] },
  { id: 'lcExpiry', label: 'Letters of credit expiring', hint: 'Open letters of credit whose documents have not come and that expire within this many days. Seen by Finance.', nums: [{ k: 'days', label: 'Expiring within', min: 1, max: 180, unit: 'days' }] },
  { id: 'missingExpiry', label: 'Expiry dates not filled in', hint: 'UAE companies with no trade licence expiry, staff with no visa, Emirates ID or passport expiry, and stock batches with no expiry date. Each person sees the records they work with.', nums: [] },
]

export function AssistSettingsPage() {
  const { can, toast } = useApp()
  const admin = can('settings', 'create')
  const [al, setAl] = useState<AlertSettings | null>(null)
  const [saved, setSaved] = useState<AlertSettings | null>(null)
  const [ai, setAi] = useState<AiSettings | null>(null)
  const [usage, setUsage] = useState<AiUsage | null>(null)
  const [form, setForm] = useState<{ enabled: boolean; bills: boolean; crm: boolean; model: string; cap: string; key: string }>({ enabled: false, bills: false, crm: false, model: 'claude-opus-5-5', cap: '300000', key: '' })
  const [msg, setMsg] = useState<{ part: 'alerts' | 'ai'; ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const load = () => {
    alertSettingsOnServer().then(r => { setAl(r.settings); setSaved(r.settings) }, e => setErr((e as Error).message))
    aiSettingsOnServer().then(r => { setAi(r); setForm({ enabled: r.enabled, bills: r.readBills, crm: r.crmHelp, model: r.model, cap: String(r.monthlyTokenCap), key: '' }) }, e => setErr((e as Error).message))
    aiUsageOnServer().then(setUsage, () => undefined)
  }
  useLoadOnce(load, [])
  const done = (part: 'alerts' | 'ai', ok: boolean, text: string) => { setMsg({ part, ok, text }); if (ok) toast('ok', text) }
  const saveAlerts = async () => {
    if (!al) return
    setBusy(true)
    try { const r = await saveAlertSettingsOnServer(al); setAl(r.settings); setSaved(r.settings); done('alerts', true, 'Alert settings saved. Everyone sees the change the next time alerts are checked.') }
    catch (e) { done('alerts', false, (e as Error).message) } finally { setBusy(false) }
  }
  const saveAi = async (clearKey = false) => {
    const cap = Number(form.cap)
    if (!Number.isInteger(cap) || cap < 1000) { done('ai', false, 'The monthly cap must be a whole number of at least 1,000 tokens.'); return }
    setBusy(true)
    try {
      await saveAiSettingsOnServer({ enabled: clearKey ? false : form.enabled, readBills: clearKey ? false : form.bills, crmHelp: clearKey ? false : form.crm, model: form.model, monthlyTokenCap: cap, ...(form.key.trim() && !clearKey ? { apiKey: form.key.trim() } : {}), ...(clearKey ? { clearKey: true } : {}) })
      done('ai', true, clearKey ? 'API key removed. AI Ask is off.' : form.enabled ? 'AI Ask is on. Users can ask questions on Reports › PROfix Assist.' : 'AI settings saved. AI Ask is off.')
      load()
    } catch (e) { done('ai', false, (e as Error).message) } finally { setBusy(false) }
  }
  // each part reads again only while nothing on it is waiting to be saved
  useOnRefresh(() => {
    if (JSON.stringify(al) === JSON.stringify(saved)) alertSettingsOnServer().then(r => { setAl(r.settings); setSaved(r.settings) }, () => undefined)
    if (!ai || (form.enabled === ai.enabled && form.bills === ai.readBills && form.crm === ai.crmHelp && form.model === ai.model && form.cap === String(ai.monthlyTokenCap) && !form.key.trim())) aiSettingsOnServer().then(r => { setAi(r); setForm({ enabled: r.enabled, bills: r.readBills, crm: r.crmHelp, model: r.model, cap: String(r.monthlyTokenCap), key: '' }) }, () => undefined)
    aiUsageOnServer().then(setUsage, () => undefined)
  })
  if (err && !al && !ai) return <EmptyState art="lock" title="Smart Alerts & AI Ask">{err}</EmptyState>
  const dirtyAlerts = !!al && JSON.stringify(al) !== JSON.stringify(saved)
  const dirtyAi = !!ai && (form.enabled !== ai.enabled || form.bills !== ai.readBills || form.crm !== ai.crmHelp || form.model !== ai.model || form.cap !== String(ai.monthlyTokenCap) || !!form.key.trim())
  const setRule = (id: AlertRule, patch: Record<string, unknown>) => setAl(a => a ? { ...a, [id]: { ...a[id], ...patch } } as AlertSettings : a)
  return (
    <div>
      <PageHeader title="Smart Alerts & AI Ask" subtitle={<span className="muted">What PROfix Assist checks on your books, and the AI Ask add-on. Alerts and answers always follow each user's role and branches.</span>} />
      <Section title={<span><BellRing size={16} aria-hidden /> {t('Smart alerts')} <Badge tone="green">Free · no AI</Badge></span>}>
        <p className="small muted">{t('Rule-based checks shown on Reports › PROfix Assist and in the Alerts bell. Switch a check off for the whole company, or change what counts.')}</p>
        {!al ? <p className="small muted">{t('Loading…')}</p> : <div className="card pad ctl-list" data-testid="alert-settings">
          {RULES.map(r => { const v = al[r.id] as Record<string, number | boolean>; return (
            <div className="ctl-row" key={r.id} data-testid={`as-${r.id}`}><div><b>{t(r.label)}</b><p className="small muted">{t(r.hint)}</p></div>
              <div className="seg-wrap" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                {r.nums.map(n => <label key={n.k} className="small" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>{t(n.label)}
                  <input type="number" min={n.min} max={n.max} value={String(v[n.k])} disabled={!admin || !v.on} aria-label={plainAttr(`${t(r.label)}: ${t(n.label)}`)} style={{ width: 90 }}
                    onChange={e => setRule(r.id, { [n.k]: e.target.value === '' ? n.min : Number(e.target.value) })} data-testid={`as-${r.id}-${n.k}`} />{t(n.unit)}</label>)}
                <div className="seg" role="group" aria-label={plainAttr(t(r.label))}>
                  <button className={v.on ? 'on' : ''} disabled={!admin} onClick={() => setRule(r.id, { on: true })} data-testid={`as-${r.id}-on`}>{tAs('On', 'switch')}</button>
                  <button className={!v.on ? 'on' : ''} disabled={!admin} onClick={() => setRule(r.id, { on: false })} data-testid={`as-${r.id}-off`}>{tAs('Off', 'switch')}</button></div>
              </div></div>) })}
        </div>}
        {admin && al && <div className="form-actions" style={{ display: 'flex', gap: 8, marginTop: 10 }}>
          {dirtyAlerts && <Btn variant="primary" disabled={busy} onClick={saveAlerts} data-testid="as-save">Save alert settings</Btn>}
          {dirtyAlerts && <Btn disabled={busy} onClick={() => setAl(saved)} data-testid="as-cancel">Cancel changes</Btn>}
        </div>}
        {msg?.part === 'alerts' && <p className={`small ${msg.ok ? '' : 'neg'}`} role="status" data-testid="as-msg">{t(msg.text)}</p>}
        {!admin && <p className="small muted">{t('Only an administrator can change these.')}</p>}
      </Section>

      <Section title={<span><Sparkles size={16} aria-hidden /> {t('AI Ask')} <Badge tone="blue">Paid add-on</Badge> {ai && <Badge tone={ai.enabled ? 'green' : 'neutral'}>{tAs(ai.enabled ? 'On' : 'Off', 'state')}</Badge>}</span>}>
        <p className="small muted">{t('Lets users type any question about the books on Reports › PROfix Assist, such as “sales last month by customer”. Claude reads only the reports the user\'s own role may open and answers with a figure, a chart and a link to the report. Each question uses AI tokens, billed to your company\'s own Anthropic account through its API key (usually a fraction of a cent a question). The monthly cap below stops questions once it is reached.')}</p>
        {!ai ? <p className="small muted">{t('Loading…')}</p> : <div className="card pad ctl-list" data-testid="ai-settings">
          <div className="ctl-row"><div><b><KeyRound size={14} aria-hidden /> {t('Anthropic API key')}</b><p className="small muted">{t(ai.hasKey ? 'Create one in the Claude Console (console.anthropic.com › API keys). It is kept encrypted on the server and never shown again; enter a new one only to replace it.' : 'Create one in the Claude Console (console.anthropic.com › API keys). It is kept encrypted on the server and never shown again.')}</p></div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              {ai.hasKey && <span className="small" data-testid="ai-key-hint">{tf('Saved key ending …{hint}', { hint: ai.keyHint ?? '' })}</span>}
              {admin && <input type="password" autoComplete="off" spellCheck={false} placeholder={ai.hasKey ? tAttr('New key (optional)') : 'sk-ant-…'} value={form.key} onChange={e => setForm(f => ({ ...f, key: e.target.value }))} aria-label={tAttr('Anthropic API key')} style={{ width: 260 }} data-testid="ai-key" />}
              {admin && ai.hasKey && <Btn size="sm" variant="danger" disabled={busy} onClick={() => saveAi(true)} data-testid="ai-key-remove">Remove key</Btn>}
            </div></div>
          <div className="ctl-row"><div><b>{t('Model')}</b><p className="small muted">{t('Claude Opus 5.5 gives the best answers. Sonnet and Haiku cost less per question.')}</p></div>
            <select value={form.model} disabled={!admin} onChange={e => setForm(f => ({ ...f, model: e.target.value }))} aria-label={tAttr('Model')} data-testid="ai-model">{ai.models.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</select></div>
          <div className="ctl-row"><div><b>{t('Monthly token cap')}</b><p className="small muted">{t('For the whole company, each calendar month. A typical question uses 2,000 to 10,000 tokens.')}</p></div>
            <input type="number" min={1000} step={1000} value={form.cap} disabled={!admin} onChange={e => setForm(f => ({ ...f, cap: e.target.value }))} aria-label={tAttr('Monthly token cap')} style={{ width: 140 }} data-testid="ai-cap" /></div>
          <div className="ctl-row"><div><b>{t('AI Ask')}</b><p className="small muted">{t(ai.hasKey || form.key.trim() ? 'Turn on to let users ask questions.' : 'Enter the API key first.')}</p></div>
            <div className="seg" role="group" aria-label={tAttr('AI Ask')}>
              <button className={form.enabled ? 'on' : ''} disabled={!admin || (!ai.hasKey && !form.key.trim())} onClick={() => setForm(f => ({ ...f, enabled: true }))} data-testid="ai-on">{tAs('On', 'switch')}</button>
              <button className={!form.enabled ? 'on' : ''} disabled={!admin} onClick={() => setForm(f => ({ ...f, enabled: false }))} data-testid="ai-off">{tAs('Off', 'switch')}</button></div></div>
          <div className="ctl-row"><div><b>{t('Read supplier bills from a file')}</b><p className="small muted">{t(ai.hasKey || form.key.trim() ? 'Adds Read from file to New purchase bill, for those who enter bills. The PDF or photo is sent to Claude with the key above and counts towards the same monthly cap: usually 5,000 to 10,000 tokens a page.' : 'Enter the API key first.')}</p></div>
            <div className="seg" role="group" aria-label={tAttr('Read supplier bills from a file')}>
              <button className={form.bills ? 'on' : ''} disabled={!admin || (!ai.hasKey && !form.key.trim())} onClick={() => setForm(f => ({ ...f, bills: true }))} data-testid="ai-bills-on">{tAs('On', 'switch')}</button>
              <button className={!form.bills ? 'on' : ''} disabled={!admin} onClick={() => setForm(f => ({ ...f, bills: false }))} data-testid="ai-bills-off">{tAs('Off', 'switch')}</button></div></div>
          <div className="ctl-row"><div><b>{t('Customer summaries and message drafts')}</b><p className="small muted">{t(ai.hasKey || form.key.trim() ? 'For those who work in the CRM: a short summary of a customer, deal or lead before a meeting, and a first draft of a message. Claude gets what that person may open, without phone numbers and email addresses. Nothing is sent by itself.' : 'Enter the API key first.')}</p></div>
            <div className="seg" role="group" aria-label={tAttr('Customer summaries and message drafts')}>
              <button className={form.crm ? 'on' : ''} disabled={!admin || (!ai.hasKey && !form.key.trim())} onClick={() => setForm(f => ({ ...f, crm: true }))} data-testid="ai-crm-on">{tAs('On', 'switch')}</button>
              <button className={!form.crm ? 'on' : ''} disabled={!admin} onClick={() => setForm(f => ({ ...f, crm: false }))} data-testid="ai-crm-off">{tAs('Off', 'switch')}</button></div></div>
        </div>}
        {admin && ai && dirtyAi && <div className="form-actions" style={{ display: 'flex', gap: 8, marginTop: 10 }}>
          <Btn variant="primary" disabled={busy} onClick={() => saveAi()} data-testid="ai-save">Save AI settings</Btn>
          <Btn disabled={busy} onClick={() => setForm({ enabled: ai.enabled, bills: ai.readBills, crm: ai.crmHelp, model: ai.model, cap: String(ai.monthlyTokenCap), key: '' })} data-testid="ai-cancel">Cancel changes</Btn></div>}
        {msg?.part === 'ai' && <p className={`small ${msg.ok ? '' : 'neg'}`} role="status" data-testid="ai-msg">{t(msg.text)}</p>}
        {ai?.updatedAt && <p className="small muted">{ai.updatedBy ? tf('Last changed {date} by {name}.', { date: ai.updatedAt.slice(0, 10), name: ai.updatedBy }) : tf('Last changed {date}.', { date: ai.updatedAt.slice(0, 10) })}</p>}
        {!admin && <p className="small muted">{t('Only an administrator can change these.')}</p>}
      </Section>

      {usage && <Section title={<span><BarChart3 size={16} aria-hidden /> {t('AI usage this month')}</span>}>
        <AskUsage used={usage.used} cap={usage.cap} month={usage.month} />
        <p className="small muted">{getLang() === 'ar' ? tf('Questions answered this month: {n}.', { n: usage.questions }) : `${usage.questions} question${usage.questions === 1 ? '' : 's'} answered this month.`}{usage.bills > 0 && ` ${getLang() === 'ar' ? tf('Supplier bills read: {n}.', { n: usage.bills }) : `${usage.bills} supplier bill${usage.bills === 1 ? '' : 's'} read.`}`}{usage.written > 0 && ` ${tCount(usage.written, 'summary or draft written.', 'summaries and drafts written.')}`}</p>
        {usage.byUser.length > 0 && <div data-testid="ai-usage-users"><DataTable compact cols={[{ key: 'user', label: 'User', noProfile: true }, { key: 'questions', label: 'Questions', type: 'num' }, { key: 'tokens', label: 'Tokens', type: 'num' }]}
          rows={usage.byUser.map(u => ({ _id: u.user, ...u }))} /></div>}
        <div data-testid="ai-usage-recent"><DataTable compact cols={[{ key: 'at', label: 'When', noProfile: true }, { key: 'user', label: 'User', noProfile: true }, { key: 'question', label: 'Question', noProfile: true },
          { key: 'status', label: 'Result', render: r => <Badge tone={r.status === 'ok' ? 'green' : r.status === 'capped' ? 'amber' : 'red'}>{tAs(r.status === 'ok' ? 'Answered' : r.status === 'capped' ? 'Cap reached' : r.status === 'refused' ? 'Declined' : 'Failed', 'question')}</Badge> },
          { key: 'tokens', label: 'Tokens', type: 'num' }]} rows={usage.recent.map((r, i) => ({ _id: String(i), ...r }))} empty="No questions asked yet." /></div>
      </Section>}
    </div>
  )
}
