/* Manufacturing: the server's own endpoints (server/src/routes/manufacturing.ts). */
import { api } from './server'
import type { SBom, SWo, SSco } from './mfgMap'

const post = <T,>(path: string, body: object = {}) => api<T>('POST', path, body)
export interface BomIn { sku: string; qty: number; lines: { sku: string; qty: number }[]; operations: { name: string; minutes: number; ratePerHour: number }[] }
export const bomSave = (b: BomIn) => post<SBom>('/boms', b)
export const bomDefault = (id: string) => post(`/boms/${id}/default`)

export interface WoIn { bomId: string; qty: number; wh: string; planned: string }
/** Save: a new draft, or the draft that was opened. */
export const woSave = (w: WoIn, was?: { id: string; version: number }) => was ? api<SWo>('PUT', `/work-orders/${was.id}`, { ...w, version: was.version }) : post<SWo>('/work-orders', w)
export const woStep = (id: string, step: 'submit' | 'cancel' | 'close') => post<SWo>(`/work-orders/${id}/${step}`)
export const woRequest = (id: string) => post<SWo & { request: { id: string; docNo: string } }>(`/work-orders/${id}/request-materials`)
export const planRequest = () => post<{ requests: string[] }>('/work-orders/request-materials')
export const woProduce = (id: string, b: { qty: number; passed: boolean; note: string; batches?: object[] }) => post<SWo & { docNo: string }>(`/work-orders/${id}/produce`, b)

export interface ScoIn { supplierId: string; bomId: string; qty: number; rate: number; wh: string; expected: string }
export const scoSave = (o: ScoIn, was?: { id: string; version: number }) => was ? api<SSco>('PUT', `/subcontract-orders/${was.id}`, { ...o, version: was.version }) : post<SSco>('/subcontract-orders', o)
export const scoStep = (id: string, step: 'submit' | 'cancel' | 'close' | 'send') => post<SSco>(`/subcontract-orders/${id}/${step}`)
export const scoReceive = (id: string, b: { qty: number; batches?: object[] }) => post<SSco>(`/subcontract-orders/${id}/receive`, b)
export const scoBill = (id: string, supplierInvoiceNo: string) => post<SSco & { bill: { id: string; docNo: string; total: string } }>(`/subcontract-orders/${id}/bill`, { supplierInvoiceNo })
