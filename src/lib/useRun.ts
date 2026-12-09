import { useApp } from './store'
import type { Data } from './types'

/** One step of a screen: on the local data in the offline demo, through the server's own endpoint in the server build.
 *  Resolves true once it is done (the screen then closes its form). */
export function useRun() {
  const { server, serverAct, act } = useApp()
  return async (local: (d: Data) => unknown, srv: () => Promise<unknown>, ok?: string | (() => string)): Promise<boolean> =>
    server ? (await serverAct(async () => { await srv(); return true }, typeof ok === 'function' ? ok() : ok)) === true : act(d => { local(d) }, ok)
}
