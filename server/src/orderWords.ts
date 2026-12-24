/** An order in a sentence by its status, with the right article: "An invoiced order", "A partly received order". */
export const anOrder = (status: string) => `${/^[aeiou]/.test(status) ? 'An' : 'A'} ${status.replace(/_/g, ' ')} order`
