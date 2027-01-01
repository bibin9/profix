import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../lib/store'
import { replaceScreen } from '../lib/backTrail'
import { ls } from '../lib/tenants'
import { t } from '../lib/i18n'
import { FS_PAGE, FS_TAB_KEY, takeTab } from '../lib/oneHome'
import { FinancialStatementsCtx, STATEMENT_TABS, type FsDates } from '../components/statementTabs'
import { ProfitLoss, BalanceSheetPage, TrialBalancePage } from './Finance'
import { CashFlowPage, CostCentresPage, BudgetsPage } from './Control'

/** Financial Statements on one page (10 Dec request, as in SuperFix): one menu entry, the statements as tabs.
 *  Each tab is the existing statement screen, unchanged. Since 13 Dec the statements are listed only here (lib/oneHome.ts);
 *  their old addresses open this page at their tab. */
type TabId = typeof STATEMENT_TABS[number]['id']
const KEY = FS_TAB_KEY
const PAGE = FS_PAGE

/** The tab named in the link (#/finance/financial-statements/pnl), else the one last used on this device, else the first. */
function tabFromHash(): string | undefined { return location.hash.replace(/^#\/?/, '').split('/')[2] || undefined }

export function FinancialStatementsPage() {
  const { allPagesOf } = useApp()
  // a statement the company's edition or country leaves out is not offered as a tab either
  const open = useMemo(() => new Set(allPagesOf('finance').map(p => p.id)), [allPagesOf])
  const tabs = STATEMENT_TABS.filter(x => open.has(x.id))
  const pick = (want?: string): TabId => (tabs.find(x => x.id === want) ?? tabs[0])?.id ?? 'pnl'
  const [tab, setTab] = useState<TabId>(() => pick(tabFromHash() ?? (() => { try { return ls.get(KEY) ?? undefined } catch { return undefined } })()))
  const [dates, setDatesState] = useState<FsDates>({})
  const setDates = (p: FsDates) => setDatesState(d => ({ ...d, ...p }))
  // a link or Back/Forward that names another tab switches to it
  useEffect(() => {
    const on = () => { const h = tabFromHash(); if (location.hash.includes(`/${PAGE}`) && h && h !== tab && tabs.some(x => x.id === h)) setTab(h as TabId) }
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  })
  // 2 Jan: a link to a statement's old address (search, Insights, a bookmark) while this page is open already shows that statement
  useEffect(() => { const h = takeTab(KEY); if (h && tabs.some(x => x.id === h)) choose(h as TabId) })
  // the last tab opened, however it was opened (a tab, a link), is where the page opens next time on this device
  useEffect(() => { try { ls.set(KEY, tab) } catch { /* ignore */ } }, [tab])
  const choose = (id: TabId) => {
    setTab(id)
    // the address names the tab, so it can be shared or bookmarked; replaceState does not reload the screen
    replaceScreen(`#/finance/${PAGE}/${id}`)
  }
  // round 14: on a phone the row scrolls; the chosen tab is scrolled into view and the row fades at the edge while more tabs lie beyond
  const rowRef = useRef<HTMLDivElement>(null)
  const [moreAfter, setMoreAfter] = useState(false)
  useEffect(() => {
    const el = rowRef.current
    if (!el) return
    const check = () => setMoreAfter(Math.abs(el.scrollLeft) + el.clientWidth < el.scrollWidth - 4)
    el.querySelector<HTMLElement>('button.on')?.scrollIntoView?.({ block: 'nearest', inline: 'center' })
    check()
    el.addEventListener('scroll', check, { passive: true }); window.addEventListener('resize', check)
    return () => { el.removeEventListener('scroll', check); window.removeEventListener('resize', check) }
  }, [tab])
  const strip = (
    <div ref={rowRef} className={moreAfter ? 'fs-tabs more-after' : 'fs-tabs'} role="tablist" aria-label={t('Financial Statements')} data-testid="fs-tabs">
      {tabs.map(x => <button key={x.id} role="tab" aria-selected={tab === x.id} className={tab === x.id ? 'on' : ''} onClick={() => choose(x.id)} data-testid={`fs-tab-${x.id}`}>{t(x.label)}</button>)}
    </div>
  )
  const body = tab === 'trial-balance' ? <TrialBalancePage /> : tab === 'pnl' ? <ProfitLoss /> : tab === 'balance-sheet' ? <BalanceSheetPage />
    : tab === 'cash-flow' ? <CashFlowPage /> : tab === 'cost-centres' ? <CostCentresPage /> : <BudgetsPage />
  return (
    <FinancialStatementsCtx.Provider value={{ tabs: strip, dates, setDates }}>
      <div className="fs-page" data-testid="financial-statements" data-tab={tab}>{body}</div>
    </FinancialStatementsCtx.Provider>
  )
}
