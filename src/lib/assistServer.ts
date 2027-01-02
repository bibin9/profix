/* Smart alerts and AI Ask on the server (15 Dec). The alerts are worked out on the server for the signed-in user's
   role and branches; the Ask box sends a plain question to the server, which asks Claude with the company's own key
   and answers from the existing reports. Nothing here keeps data in the browser. */
import { api } from './server'

export type AlertRule = 'overdueInvoices' | 'latePayers' | 'billsDue' | 'shortStock' | 'slowStock' | 'unusualExpenses' | 'lowMargin' | 'cashFlow' | 'customerPrices' | 'oldDrafts'
  | 'licenceExpiry' | 'staffDocs' | 'batchExpiry' | 'quoteExpiry' | 'lcExpiry' | 'missingExpiry'
export type AlertArea = 'money_in' | 'money_out' | 'stock' | 'margin' | 'expenses' | 'cash' | 'drafts' | 'expiry'
export type AlertOpen = { kind: 'invoice'; id: string } | { kind: 'bill'; id: string } | { kind: 'item'; sku: string } | { kind: 'draft'; id: string }
  | { kind: 'party'; type: 'customers' | 'suppliers'; id: string } | { kind: 'account'; code: string }
  | { kind: 'quote'; id: string } | { kind: 'page'; module: string; page: string }
export interface SmartAlert {
  id: AlertRule; area: AlertArea; severity: 'high' | 'medium' | 'info'; title: string; detail: string; count: number; amount?: string
  rows: { key: string; label: string; sub: string; amount?: string; days?: number; open?: AlertOpen }[]; more: number; report?: { module: string; page: string }
}
export interface SmartAlerts { asOf: string; alerts: SmartAlert[]; rules: { id: AlertRule; label: string; on: boolean }[] }
export const smartAlertsOnServer = (branch?: string) => api<SmartAlerts>('GET', `/smart-alerts${branch && branch !== 'all' ? `?branch=${encodeURIComponent(branch)}` : ''}`)

export interface AlertSettings {
  overdueInvoices: { on: boolean }; latePayers: { on: boolean; days: number; count: number }; billsDue: { on: boolean; days: number }
  shortStock: { on: boolean }; slowStock: { on: boolean; days: number }; unusualExpenses: { on: boolean; pct: number; minAmount: number }
  lowMargin: { on: boolean; pct: number; days: number }; cashFlow: { on: boolean; days: number }
  /** BR-103: customer prices ending within these days */
  customerPrices?: { on: boolean; days: number }
  oldDrafts?: { on: boolean; days: number }
  /** 26 Dec: expiry dates ahead of the day, and the records that should have one and do not */
  licenceExpiry?: { on: boolean; days: number }; staffDocs?: { on: boolean; days: number }; batchExpiry?: { on: boolean; days: number }
  quoteExpiry?: { on: boolean; days: number }; lcExpiry?: { on: boolean; days: number }; missingExpiry?: { on: boolean }
}
export const alertSettingsOnServer = () => api<{ settings: AlertSettings; defaults: AlertSettings; labels: Record<AlertRule, string> }>('GET', '/settings/alerts')
export const saveAlertSettingsOnServer = (s: AlertSettings) => api<{ settings: AlertSettings }>('PUT', '/settings/alerts', s)

export interface AiStatus { enabled: boolean; /** this user may read supplier bills from a file */ readBills: boolean; /** and have customers summed up and messages drafted */ crmHelp: boolean; configured: boolean; model: string; cap: number; used: number; questions: number; month: string; canManage: boolean; canAsk: boolean }
export const aiStatusOnServer = () => api<AiStatus>('GET', '/ai/status')
export interface AiSettings { enabled: boolean; readBills: boolean; crmHelp: boolean; hasKey: boolean; keyHint: string | null; model: string; monthlyTokenCap: number; updatedAt: string | null; updatedBy: string | null
  models: { id: string; label: string }[]; used: number; questions: number; month: string; canManage: boolean }
export const aiSettingsOnServer = () => api<AiSettings>('GET', '/settings/ai')
export const saveAiSettingsOnServer = (b: { enabled: boolean; readBills?: boolean; crmHelp?: boolean; model: string; monthlyTokenCap: number; apiKey?: string; clearKey?: boolean }) =>
  api<{ enabled: boolean; readBills: boolean; hasKey: boolean; keyHint: string | null; model: string; monthlyTokenCap: number }>('PUT', '/settings/ai', b)

export interface AskData { ref: string; title: string; columns: { key: string; label: string; type: 'text' | 'money' | 'number' | 'pct' }[]; rows: Record<string, string | number | null>[]
  totals?: Record<string, string>; notes?: string[]; report?: { module: string; page: string } }
export interface AskAnswer { status: 'ok' | 'capped' | 'error' | 'refused'; answer: string; data: AskData | null; chart: 'bar' | 'line' | 'pie' | 'none'; tools: string[]
  tokens: { input: number; output: number }; usage: { used: number; cap: number; month: string } }
export const aiAskOnServer = (question: string) => api<AskAnswer>('POST', '/ai/ask', { question })
export interface AiUsage { month: string; used: number; questions: number; bills: number; /** customer summaries and message drafts */ written: number; cap: number; model: string; byUser: { user: string; questions: number; tokens: number }[]
  recent: { at: string; user: string; question: string; status: string; tokens: number; tools: string[] }[] }
export const aiUsageOnServer = () => api<AiUsage>('GET', '/ai/usage')

let focusOn: string | null = null
/** Open PROfixs Assist on one alert (the Alerts bell): the Smart alerts card scrolls to it once loaded. */
export const focusAlert = (rule: string) => { focusOn = rule }
export const takeAlertFocus = () => { const h = focusOn; focusOn = null; return h }
