/** The fields the Company Profile form edits and saves with Save profile (theme, valuation, base currency and features
 *  save on their own, at once). */
export const PROFILE_FIELDS = ['name', 'legalName', 'trn', 'phone', 'email', 'fiscalYearStart', 'address', 'docFooter', 'logo', 'printBank', 'printNotes', 'signature'] as const
export type ProfileField = typeof PROFILE_FIELDS[number]
type Profile = Partial<Record<ProfileField, string | undefined>>

/** The fields that differ between what is saved and what is on the form; a blank and a missing value are the same
 *  (retest review 11 Dec: a Save bar at the foot shows only while something is unsaved). */
export function profileChanges(saved: Profile, form: Profile): ProfileField[] {
  return PROFILE_FIELDS.filter(k => (saved[k] ?? '') !== (form[k] ?? ''))
}
