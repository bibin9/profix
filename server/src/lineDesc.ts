import { z } from 'zod'

/** 25 Dec 2026 (client): the description typed on a document line. Blank: the item master's description is shown. As long as the item master's own (2000). */
export const LineDesc = z.string().trim().max(2000, 'The description can be 2,000 characters at most.').default('')
