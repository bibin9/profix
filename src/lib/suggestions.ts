/* CRM stage 4: what to do next with a customer or a deal, worked out on the server from the company's own records, and Claude's
   summary before a meeting and first draft of a message. The offline demo has none of them. */
import { api } from './server'
import { getLang, t, tCount, tf } from './i18n'
import { fmtAED, fmtDate, fmtQty, today } from './util'
import type { MsgAbout, MsgChannel } from './crmMessages'

export type SuggestKind = 'quiet' | 'repeat' | 'drop' | 'margin' | 'together' | 'pace'
export interface SuggestItem { sku: string; name: string; qty: number; times: number; every: number; since: number }
export interface Suggestion { kind: SuggestKind; id: string; name: string; customerId: string; ownerId: string | null; owner: string | null; p: Record<string, string | number>; items?: SuggestItem[]; on: string }
export interface Suggestions { on: boolean; rows: Suggestion[]; more: number; soon?: { amount: string; customers: number } }

export const suggestionsOnServer = (q: { customer?: string; deal?: string; who?: string }) => api<Suggestions>('GET', `/crm-suggestions?${new URLSearchParams(q as Record<string, string>)}`)
export const hideSuggestionOnServer = (s: Suggestion) => api<{ days: number }>('POST', '/crm-suggestions/hide', { kind: s.kind, id: s.id })
export const suggestionsSwitchOnServer = (on: boolean) => api<{ suggestions: boolean }>('PUT', '/crm-setup/suggestions', { on })

const days = (n: string | number) => tCount(Number(n), 'day', 'days')
export const SUGGEST_TITLE: Record<SuggestKind, string> = { quiet: 'Has stopped buying', repeat: 'Due to buy again', drop: 'Buys much less', margin: 'Margin has fallen', together: 'May also need', pace: 'Left alone for long' }
/** Why it is suggested, with the figures it comes from. */
export function suggestWhy({ kind, p, items }: Suggestion): string {
  if (kind === 'quiet') return tf('Usually buys every {every}. The last invoice was {since} ago.', { every: days(p.every!), since: days(p.since!) })
  if (kind === 'repeat') return (items ?? []).slice(0, 3).map(itemWhy).join(' ') + ((Number(p.n) > 3) ? ` ${tf('And {n} more.', { n: Number(p.n) - 3 })}` : '')
  if (kind === 'drop') return tf('{now} in the last {days}, {before} in the {days} before: {pct}% less.', { now: fmtAED(Number(p.now)), before: fmtAED(Number(p.before)), days: days(p.days!), pct: p.pct! })
  if (kind === 'margin') return tf('{now}% in the last {days}, {before}% in the {days} before.', { now: p.now!, before: p.before!, days: days(p.days!) })
  if (kind === 'together') return tf('{item}: {both} of {of} other customers who buy {with} also buy it.', { item: p.item!, both: p.both!, of: p.of!, with: p.with! })
  return p.every ? tf('No contact for {since}. In the deals you won there was one about every {every}.', { since: days(p.since!), every: days(p.every) }) : tf('No contact for {since}, and none is planned.', { since: days(p.since!) })
}
export const itemWhy = (i: SuggestItem) => tf('{item}: {qty} about every {every}, last {since} ago.', { item: i.name, qty: fmtQty(i.qty), every: days(i.every), since: days(i.since) })
/** What the follow-up it plans is called. */
export const suggestSubject = (s: Suggestion) => t(s.kind === 'quiet' ? 'Ask why they stopped buying' : s.kind === 'repeat' ? 'Offer the items they buy again' : s.kind === 'drop' ? 'Ask why they buy less' : s.kind === 'margin' ? 'Check the prices we give them' : s.kind === 'together' ? 'Offer what similar customers buy' : 'Follow up')
export const followOn = (s: Suggestion) => (s.on > today() ? tf('Best on {date}', { date: fmtDate(s.on) }) : '')

export interface Brief { headline: string; points: string[]; ask: string[]; /** points left out: a figure in them is not in the records */ dropped: number; used: Record<string, number> }
export interface Draft { subject: string; body: string; /** figures that are not in the records */ check: string[]; used: Record<string, number> }
export const briefOnServer = (about: MsgAbout) => api<Brief>('POST', '/ai/crm', { task: 'brief', about, lang: getLang() === 'ar' ? 'ar' : 'en' })
export const draftOnServer = (about: MsgAbout, b: { words: string; to: string; channel: MsgChannel; lang: 'en' | 'ar' }) => api<Draft>('POST', '/ai/crm', { task: 'draft', about, ...b })
