/* CRM stage 3c: customer complaints as the server keeps them. The offline demo has none. */
import { api } from './server'
import type { Data } from './types'
import { tCount, tf } from './i18n'

export const TICKET_PRIORITIES = ['Urgent', 'High', 'Medium', 'Low'] as const
export type TicketPriority = typeof TICKET_PRIORITIES[number]
export const TICKET_RESULTS = ['Repaired', 'Replaced', 'Credit or refund', 'Explained', 'Not accepted', 'Other'] as const
export type TicketStatus = 'New' | 'In progress' | 'Waiting' | 'Resolved' | 'Closed' | 'Cancelled'
export interface Ticket {
  id: string; no: string; customerId: string; customerName: string; contact: string; subject: string; details: string; category: string; priority: TicketPriority; status: TicketStatus
  branchId: string | null; teamId: string | null; team: string | null; ownerId: string | null; owner: string | null; sku: string | null; serial: string | null; warranty: boolean | null; warrantyNote: string
  invoiceId: string | null; invoiceNo: string | null; orderId: string | null; orderNo: string | null; serviceCallId: string | null; serviceCallNo: string | null
  opened: string; openedAt: string; startedAt: string | null; dueAt: string; waitingSince: string | null; waitedMin: number; escalatedAt: string | null; resolvedAt: string | null; resolvedOn: string | null
  result: string | null; resolution: string; reopened: number; closedAt: string | null; rating: number | null; feedback: string; version: number
}
export type TicketStep = 'start' | 'resolve' | 'wait' | 'resume' | 'visit' | 'close' | 'reopen' | 'cancel'
export interface TicketFull extends Ticket { actions: TicketStep[]; canEdit: boolean; canNote: boolean; notes: { id: string; body: string; at: string; by: string | null }[] }
export interface TicketCategory { id: string; label: string; teamId: string | null; active: boolean }
export interface TicketSetup { categories: TicketCategory[]; hours: Record<TicketPriority, number>; escalateHours: number | null }
export interface TicketDoc { id: string; no: string; date: string; total: string; skus: string[] }
export interface TicketAbout { invoices: TicketDoc[]; orders: TicketDoc[]; warranty: { covered: boolean; note: string; sku: string | null } | null }
export interface TicketForm { customerId: string; contact: string; subject: string; details: string; category: string; priority: TicketPriority; ownerId: string | null; teamId?: string | null; branchId?: string | null; sku: string | null; serial: string | null; invoiceId: string | null; orderId: string | null; version?: number }

export const ticketOnServer = (id: string) => api<TicketFull>('GET', `/tickets/${id}`)
export const ticketAboutOnServer = (customerId: string, serial: string) => api<TicketAbout>('GET', `/tickets/about?customerId=${encodeURIComponent(customerId)}${serial ? `&serial=${encodeURIComponent(serial)}` : ''}`)
export const saveTicketOnServer = (b: TicketForm, id?: string) => api<TicketFull>(id ? 'PUT' : 'POST', `/tickets${id ? `/${id}` : ''}`, b)
export const ticketStepOnServer = (id: string, step: TicketStep | 'notes', body: object = {}) => api<TicketFull>('POST', `/tickets/${id}/${step}`, body)
export const ticketSetupOnServer = (b: TicketSetup) => api<TicketSetup>('PUT', '/crm-setup/tickets', b)

export const tickets = (d: Data): Ticket[] => d.tickets ?? []
export const ticketCategories = (d: Data): TicketCategory[] => d.crmSetup?.tickets?.categories ?? []
export const categoryName = (d: Data, id: string) => ticketCategories(d).find(c => c.id === id)?.label ?? id
export const isOpenTicket = (t: Ticket) => t.status === 'New' || t.status === 'In progress' || t.status === 'Waiting'
/** Its time runs and has passed. One that waits for the customer is not late meanwhile. */
export const isLate = (t: Ticket, now = Date.now()) => (t.status === 'New' || t.status === 'In progress') && Date.parse(t.dueAt) <= now
/** Resolved within its time; null while it is open or when it was cancelled. */
export const inTime = (t: Ticket): boolean | null => (t.resolvedAt ? Date.parse(t.resolvedAt) <= Date.parse(t.dueAt) : null)
/** How long it took to resolve, without the time it waited for the customer. */
export const hoursTaken = (t: Ticket): number | null => (t.resolvedAt ? Math.max(0, Math.round(((Date.parse(t.resolvedAt) - Date.parse(t.openedAt)) / 60_000 - t.waitedMin) / 6) / 10) : null)
/** "5 hours left", "2 days late". */
export function timeLeft(t: Ticket, now = Date.now()): string {
  const h = (Date.parse(t.dueAt) - now) / 3_600_000, n = Math.abs(h)
  const long = n >= 48 ? tCount(Math.round(n / 24), 'day', 'days') : n >= 1 ? tCount(Math.round(n), 'hour', 'hours') : tCount(Math.max(1, Math.round(n * 60)), 'minute', 'minutes')
  return h >= 0 ? tf('{time} left', { time: long }) : tf('{time} late', { time: long })
}
export const priorityTone = (p: string) => (p === 'Urgent' ? 'red' : p === 'High' ? 'amber' : p === 'Medium' ? 'blue' : 'neutral') as 'red' | 'amber' | 'blue' | 'neutral'
export const ticketTone = (s: string) => (s === 'New' ? 'amber' : s === 'In progress' ? 'blue' : s === 'Waiting' ? 'neutral' : s === 'Resolved' ? 'teal' : s === 'Closed' ? 'green' : 'neutral') as 'amber' | 'blue' | 'neutral' | 'teal' | 'green'
/** "Waiting" alone does not say for whom. */
export const statusWord = (s: string) => (s === 'Waiting' ? 'Waiting for customer' : s)
