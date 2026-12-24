/** A word or name in a sentence with its article: "an expense claim", "a leave request". */
export const withArticle = (words: string) => `${/^[aeiou]/i.test(words) ? 'an' : 'a'} ${words}`
/** A document in a sentence by its status: "An invoiced order", "A declined quotation". */
export const anItsStatus = (status: string, what: string) => { const s = withArticle(`${status.replace(/_/g, ' ')} ${what}`); return s[0]!.toUpperCase() + s.slice(1) }
/** An order in a sentence by its status, with the right article: "An invoiced order", "A partly received order". */
export const anOrder = (status: string) => anItsStatus(status, 'order')
