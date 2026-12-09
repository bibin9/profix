import type { SEmployeeIn } from './server'
import { today } from './util'

/** The new-employee form (HR › Employees, and + New employee on an expense claim). */
export type EmpForm = Omit<SEmployeeIn, 'leaveBalance'> & { leaveBalance: string }
export const blankEmp = (branchId: string): EmpForm => ({ name: '', nationality: '', department: '', designation: '', branchId, joinDate: today(), email: '', phone: '', basic: '', housing: '', transport: '', other: '',
  visaType: 'Employment', visaExpiry: null, eidNo: '', eidExpiry: null, passportNo: '', passportExpiry: null, laborCardNo: '', payMethod: 'bank', bankName: '', iban: '', routingCode: '', leaveBalance: '0', userId: null })
