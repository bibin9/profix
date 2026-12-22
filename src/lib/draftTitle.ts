import { tf, t as tx } from './i18n'
import type { DraftEdit } from './server'

/** The heading of a posting form: the same words on every one of them for a new document, a draft being changed, and an amend. */
export function draftTitle(draft: DraftEdit | null | undefined, type: string, fresh: string): string {
  if (draft?.amend) return draft.amend.no ? tf('Amend {no}', { no: draft.amend.no }) : tf('Amend {type}', { type: tx(type) })
  return draft ? tf('Edit {type} draft', { type: tx(type) }) : fresh
}
/** An amended document keeps its date, so the form shows it and does not offer to change it. */
export const keptDate = (draft: DraftEdit | null | undefined) => draft?.amend ? { disabled: true, title: tx('An amended document keeps its date.') } : {}
