/** Counts what the user has saved, so a record or popup that was open while something was saved on it is drawn afresh when
 *  Back returns to it, and never offers the finished step again (26 Dec, components/Keep). */
let saves = 0
export const savesSoFar = () => saves
/** Not a step on a record: marking alerts as read, the branch the top bar is on, and display settings kept by themselves. */
const QUIET = /^\/(notifications\/read|auth\/branch|me\/settings)\b/
export const noteSave = (path = '') => { if (!QUIET.test(path)) saves++ }
