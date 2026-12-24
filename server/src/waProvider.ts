import { randomUUID } from 'node:crypto'
import { PROMO_WORDS, showNumber } from './waRules.js'

/* WhatsApp PR 1 (22 Dec): one connection layer for every WhatsApp provider (360dialog, Twilio, Gupshup or Meta's Cloud
   API direct). Each plugs in behind this interface, so the provider can be changed without touching the log, the
   templates or the opt-ins. A connector never decides that a message was delivered or read on its own: only the
   provider's answer to a status check does (in PR 5, Meta's signed webhook as well).

   Only the test connection exists so far, as for e-invoicing. It never leaves PROfix: it takes a message as a provider
   would, gives a reference, and moves its status Sent → Delivered → Read each time it is asked; it reviews templates as
   Meta would for the basic rules. Every message it takes is stored as a test. */

export interface WaSend { to: string; templateName: string; language: 'en' | 'ar'; params: string[]; phoneNumberId: string }
export type WaSendAnswer = { status: 'sent'; ref: string } | { status: 'failed'; error: string }
export type WaMsgStatus = 'sent' | 'delivered' | 'read' | 'failed'
export interface WaTemplateIn { name: string; language: 'en' | 'ar'; category: 'UTILITY'; body: string; wabaId: string }
export type WaTemplateAnswer = { status: 'pending'; ref: string } | { status: 'approved'; ref: string } | { status: 'rejected'; ref?: string; reason: string }

export interface WaConnector {
  id: string
  name: string
  /** true: nothing leaves PROfix, and every message is marked as a test */
  test: boolean
  /** checks the token and the ids work; the message says why when they do not */
  check(token: string, c: { number: string; phoneNumberId: string; wabaId: string }): Promise<{ ok: boolean; message: string }>
  /** hands one template message to the provider; 'sent' means taken, not yet delivered */
  send(token: string, m: WaSend): Promise<WaSendAnswer>
  /** asks the provider where a sent message stands */
  status(token: string, m: { ref: string; to: string; current: WaMsgStatus }): Promise<{ status: WaMsgStatus; error?: string }>
  /** submits a template for Meta's review */
  submitTemplate(token: string, t: WaTemplateIn): Promise<WaTemplateAnswer>
  /** asks Meta where a submitted template stands */
  templateStatus(token: string, t: WaTemplateIn & { ref: string }): Promise<WaTemplateAnswer>
}

/** The test connection's own failure, so the log can show one: a number ending in 0000 is "not on WhatsApp". */
export const TEST_UNREACHABLE = /0000$/
const NEXT: Record<WaMsgStatus, WaMsgStatus> = { sent: 'delivered', delivered: 'read', read: 'read', failed: 'failed' }

export const testConnector: WaConnector = {
  id: 'test', name: 'Test connection', test: true,
  async check(token, c) {
    if (token.trim().length < 12) return { ok: false, message: 'The test connection takes any access token of 12 characters or more.' }
    if (!c.number || !c.phoneNumberId || !c.wabaId) return { ok: false, message: 'Fill in the WhatsApp number, the phone number ID and the WhatsApp Business Account ID first.' }
    return { ok: true, message: 'The test connection answered. Nothing leaves PROfix on it.' }
  },
  async send(_token, m) {
    if (TEST_UNREACHABLE.test(m.to)) return { status: 'failed', error: `${showNumber(m.to)} is not on WhatsApp (test connection).` }
    return { status: 'sent', ref: `wamid.TEST.${randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase()}` }
  },
  async status(_token, m) {
    return { status: NEXT[m.current] }
  },
  async submitTemplate(_token, t) {
    return { status: 'pending', ref: `TEST-TPL-${t.name.slice(0, 20).toUpperCase()}-${t.language.toUpperCase()}-${randomUUID().slice(0, 6).toUpperCase()}` }
  },
  async templateStatus(_token, t) {
    const w = PROMO_WORDS.exec(t.body)
    if (w) return { status: 'rejected', ref: t.ref, reason: `A utility template cannot read as an advert ("${w[0]}"). Take that word out, or send offers another way.` }
    return { status: 'approved', ref: t.ref }
  },
}

export const WA_CONNECTORS: Record<string, WaConnector> = { test: testConnector }
export const waConnectorOf = (provider: string | null | undefined): WaConnector | null => (provider && WA_CONNECTORS[provider]) || null
