import { createContext } from 'react'

/** Round 9 (UAT retest): a form's footer (Actions in drawers/common.tsx) tells its buttons that they are footer steps, and
 *  whether the form is working on a save of its own before it reaches the server (the purchase order's stock check). While a
 *  save runs, every footer step waits and the pressed one shows Saving… (Btn in components/ui.tsx). */
export const FootSaving = createContext<{ saving: boolean } | null>(null)
