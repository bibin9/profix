import { createContext } from 'react'

/** The panel spec a Drawer shows, so its header can offer Open in new window for a saved record (15 Dec). */
export const DrawerSpecOf = createContext<({ kind: string } & Record<string, unknown>) | null>(null)
