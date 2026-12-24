import { z } from 'zod'

/** `ids` on a document list: only these documents, whatever their date. The lists hold the newest 500; an older one that a search,
 *  a report or a link names is read this way (performance test, 24 Dec). The branch and role rules of the list still apply. */
export const DocIds = z.string().max(8000).transform(s => [...new Set(s.split(',').filter(Boolean))]).pipe(z.array(z.string().max(80)).min(1).max(100)).optional()
