import { createContext, useContext, useEffect, type ReactNode } from 'react'

/** Financial Statements (one page, 10 Dec request, as in SuperFix): the statement screens are shown one at a time under one menu
 *  entry, with tabs to switch. Inside that page the screens' own header draws the tabs just below the title, and the dates
 *  picked on one statement carry over to the next. Outside it (the separate menu entries) nothing changes. */
export interface FsDates { preset?: string; from?: string; to?: string; asOf?: string; /** the Columns choice */ split?: string }
export interface FsCtx { tabs: ReactNode; dates: FsDates; setDates: (p: FsDates) => void }
export const FinancialStatementsCtx = createContext<FsCtx | null>(null)
export const useFinancialStatements = () => useContext(FinancialStatementsCtx)

/** Inside Financial Statements, keeps the shared dates in step with a statement's own date fields (no-op elsewhere). */
export function useShareDates(p: FsDates) {
  const fs = useFinancialStatements()
  useEffect(() => {
    if (!fs) return
    const d = fs.dates
    if ((p.from !== undefined && p.from !== d.from) || (p.to !== undefined && p.to !== d.to) || (p.asOf !== undefined && p.asOf !== d.asOf) || (p.preset !== undefined && p.preset !== d.preset)) fs.setDates(p)
  })
  return fs?.dates
}

/** The statements offered as tabs, in this order. */
export const STATEMENT_TABS = [
  { id: 'trial-balance', label: 'Trial Balance' },
  { id: 'pnl', label: 'Profit & Loss' },
  { id: 'balance-sheet', label: 'Balance Sheet' },
  { id: 'cash-flow', label: 'Cash Flow' },
  { id: 'cost-centres', label: 'Profit & Loss by Cost Centre' },
  { id: 'budgets', label: 'Budget vs Actual' },
] as const
