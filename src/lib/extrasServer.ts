/* Shift Roster and Custom Fields: the server's own endpoints (server/src/routes/roster.ts and customfields.ts). */
import { api } from './server'
import type { CFDoctype, CustomField } from './customize'

export interface SRoster { employees: { id: string; name: string; designation: string; joinDate: string }[]; shifts: { empId: string; date: string; shiftId: string }[]; leaves: { empId: string; from: string; to: string }[]; canEdit: boolean }
export const rosterWeek = (from: string) => api<SRoster>('GET', `/shifts?from=${from}`)
export const rosterSet = (b: { empId: string; date: string; shiftId: string }) => api<{ ok: true }>('PUT', '/shifts', b)
export const rosterCopy = (from: string) => api<{ copied: number; onLeave: number }>('POST', '/shifts/copy', { from })

export const customFieldAdd = (b: Omit<CustomField, 'id'>) => api<{ id: string }>('POST', '/custom-fields', b)
export const customFieldRemove = (id: string) => api<{ records: number }>('DELETE', `/custom-fields/${encodeURIComponent(id)}`)
export const customValuesSave = (doctype: CFDoctype, id: string, values: Record<string, string | number | boolean>) => api<object>('PUT', `/custom-values/${doctype}/${encodeURIComponent(id)}`, { values })
