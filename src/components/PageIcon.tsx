import {
  BarChart3, Boxes, ShoppingCart, BadgeDollarSign, Landmark, Users, IdCard, FolderKanban, Factory, ReceiptText, Database, Building2, Settings,
  Package, Warehouse, ArrowLeftRight, PackageCheck, ClipboardList, FileText, HandCoins, Wallet, Banknote, MessageSquareText, MessageSquareWarning, FileSignature,
  Receipt, Undo2, Target, Kanban, CalendarCheck, CalendarDays, ListChecks, Clock3, Hammer, Truck, Scale, BookOpen, Percent, Contact, UserPlus,
} from 'lucide-react'
import { createElement, type ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import type { ModuleId } from '../lib/types'

/*
 * The small picture beside each page title (graphics review 11 Dec: "icons on cards and page headers, as on Projects,
 * makes the modules look like one product"). A page without its own picture shows its module's.
 */
const S = 18
const MODULE: Record<ModuleId, LucideIcon> = {
  reports: BarChart3, inventory: Boxes, procurement: ShoppingCart, sales: BadgeDollarSign,
  finance: Landmark, crm: Users, hr: IdCard, projects: FolderKanban, manufacturing: Factory,
  transactions: ReceiptText, masters: Database, branches: Building2, settings: Settings,
}
const PAGE: Record<string, LucideIcon> = {
  'inventory:items': Package, 'inventory:stock': Warehouse, 'inventory:transfers': ArrowLeftRight,
  'procurement:orders': ClipboardList, 'procurement:receipts': PackageCheck, 'procurement:returns': Undo2,
  'sales:enquiries': MessageSquareText, 'sales:quotations': FileSignature, 'sales:orders': ClipboardList,
  'sales:invoices': Receipt, 'sales:returns': Undo2, 'sales:packages': Truck,
  'finance:bills': FileText, 'finance:supplier-payments': Wallet, 'finance:receipts': HandCoins,
  'finance:bank': Banknote, 'finance:balances': Scale, 'finance:journal': BookOpen, 'finance:vat': Percent,
  'crm:leads': UserPlus, 'crm:my-work': ListChecks, 'crm:conversations': MessageSquareText, 'crm:complaints': MessageSquareWarning, 'crm:pipeline': Kanban, 'crm:forecast': Target, 'crm:customers': Contact, 'crm:suppliers': Building2,
  'hr:employees': IdCard, 'hr:attendance': CalendarCheck, 'hr:leave': CalendarDays, 'hr:payroll': Banknote,
  'settings:print-templates': FileText,
  'projects:tasks': ListChecks, 'projects:timesheets': Clock3, 'manufacturing:work-orders': Hammer,
}

// Pictures are made when asked for, not when this file loads, so plain node tests can import pages that use it.
export function pageIcon(module: ModuleId, page: string): ReactNode {
  const Icon = PAGE[`${module}:${page}`] ?? MODULE[module]
  return Icon ? createElement(Icon, { size: S }) : null
}
