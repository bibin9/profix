import { createContext, useContext } from 'react'

/** 31 Dec: the Report Explorer leaves out a report's own heading and its buttons. A button the report still needs there goes
 *  into the Explorer's bar (`bar`), and a profitability report opens on this page, beside the folders (`profit`). */
export interface ExplorerHost { bar: HTMLElement | null; /** False when that report is not among this person's folders. */ profit: (view: string, patch: Record<string, unknown>) => boolean }
export const ExplorerHostCtx = createContext<ExplorerHost | null>(null)
export const useExplorerHost = () => useContext(ExplorerHostCtx)
