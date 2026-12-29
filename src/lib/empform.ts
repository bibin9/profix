import type { SEmployeeIn } from './server'
import { today } from './util'

/** The new-employee form (HR › Employees, and + New employee on an expense claim). */
export type EmpForm = Omit<SEmployeeIn, 'leaveBalance'> & { leaveBalance: string }
export const blankEmp = (branchId: string): EmpForm => ({ name: '', nationality: '', department: '', designation: '', branchId, joinDate: today(), email: '', phone: '', basic: '', housing: '', transport: '', other: '',
  visaType: 'Employment', visaExpiry: null, eidNo: '', eidExpiry: null, passportNo: '', passportExpiry: null, laborCardNo: '', payMethod: 'bank', bankName: '', iban: '', routingCode: '', leaveBalance: '0', userId: null, managerId: null, lastDay: null, costCentre: null })

export type DocName = 'Visa' | 'Emirates ID' | 'Passport'
/** 26 Dec: the expiry dates the form still needs. A UAE national has no visa; a mission visa gets its dates when the mission is started. The server applies the same rule. */
export const empDocsMissing = (f: Pick<EmpForm, 'visaType' | 'visaExpiry' | 'eidExpiry' | 'passportExpiry'>): DocName[] =>
  ([['Visa', f.visaType === 'National' || f.visaType === 'Mission' || !!f.visaExpiry], ['Emirates ID', !!f.eidExpiry], ['Passport', !!f.passportExpiry]] as [DocName, boolean][]).filter(([, ok]) => !ok).map(([d]) => d)
