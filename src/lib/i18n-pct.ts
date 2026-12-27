/* Arabic for the percentages fixes (27 Dec): a very large rise on the period before reads as a multiple. */
export const PCT_AR: Record<string, string> = {
  // only rises of ten times or more are shown this way, so the number is always 11 or more (ضعفًا, the singular accusative)
  '{n}×': '{n} ضعفًا',
}
