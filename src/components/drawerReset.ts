import { createContext } from 'react'

/** Set for a screen that creates a transaction: starts its form again. The drawer then shows Reset and Cancel beside Save. */
export const DrawerReset = createContext<null | (() => void)>(null)
