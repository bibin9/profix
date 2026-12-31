/* Which print template to open when Settings, Print Templates is reached from a document's Customise panel. */
let asked = ''
export const askTemplate = (id: string) => { asked = id }
/** Read while the screen is drawn, which can happen more than once; forgotten once it is on the screen. */
export const askedTemplate = () => asked
export const forgetAsked = () => { asked = '' }
