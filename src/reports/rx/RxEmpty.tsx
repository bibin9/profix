/* A compact, illustrated empty state for report screens and widgets. The drawing is decoration only: it never shows
   numbers, so an empty report is never dressed up with made-up figures. */
import type { ReactNode } from 'react'
import { t } from '../../lib/i18n'

export function RxEmpty({ title, children, action, kind = 'search', testid }: { title: string; children?: ReactNode; action?: ReactNode; kind?: 'search' | 'chart' | 'board'; testid?: string }) {
  return (
    <div className="rx-empty" data-testid={testid} role="status">
      <svg className="rx-empty-art" width="132" height="92" viewBox="0 0 132 92" aria-hidden focusable="false">
        <defs>
          <linearGradient id="rxe-a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#7054D6" stopOpacity=".55" /><stop offset="1" stopColor="#7054D6" stopOpacity=".18" /></linearGradient>
          <linearGradient id="rxe-b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#087F83" stopOpacity=".55" /><stop offset="1" stopColor="#087F83" stopOpacity=".18" /></linearGradient>
        </defs>
        <rect x="6" y="10" width="96" height="72" rx="10" className="rx-empty-sheet" />
        {kind === 'board' ? <>
          <rect x="14" y="20" width="36" height="22" rx="5" fill="url(#rxe-a)" /><rect x="56" y="20" width="38" height="22" rx="5" fill="url(#rxe-b)" />
          <rect x="14" y="48" width="80" height="26" rx="5" className="rx-empty-dash" />
          <path d="M54 61h0M48 61h12M54 55v12" stroke="#2459A8" strokeWidth="2.4" strokeLinecap="round" />
        </> : <>
          <rect x="18" y="52" width="10" height="20" rx="3" fill="url(#rxe-a)" /><rect x="34" y="40" width="10" height="32" rx="3" fill="url(#rxe-b)" />
          <rect x="50" y="58" width="10" height="14" rx="3" className="rx-empty-dash" /><rect x="66" y="46" width="10" height="26" rx="3" className="rx-empty-dash" />
          <path d="M18 30h44M18 22h28" stroke="#B6C4D8" strokeWidth="3" strokeLinecap="round" />
        </>}
        {kind !== 'board' && <g transform="translate(88 44)"><circle cx="14" cy="14" r="13" className="rx-empty-lens" /><path d="M24 24l12 12" stroke="#2459A8" strokeWidth="5" strokeLinecap="round" /></g>}
      </svg>
      <div className="rx-empty-text">
        <b>{t(title)}</b>
        {children && <span>{typeof children === 'string' ? t(children) : children}</span>}
        {action && <div className="rx-empty-action">{action}</div>}
      </div>
    </div>
  )
}
