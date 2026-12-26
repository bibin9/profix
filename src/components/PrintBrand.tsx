import type { ReactNode } from 'react'
import { useApp } from '../lib/store'
import { isLogo } from '../lib/letterhead'

/** The top line of a printed screen: the words on one side and the company's logo on the other (26 Dec). Shown on paper only. */
export function PrintBrand({ children, className = 'print-brand' }: { children: ReactNode; className?: string }) {
  const { logo } = useApp().idx.data.company
  return <div className={`${className} print-lh`}><span>{children}</span>{isLogo(logo) && <img className="print-logo" src={logo} alt="" />}</div>
}
