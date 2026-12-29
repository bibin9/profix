// Imports nothing: it is read while other modules load, some of which import each other in a circle.
/** The fixed primary groups (as in Tally), by id and nature; the screens show their names. Your own groups go under them. */
export const PRIMARY_GROUPS: Record<string, string> = {
  'g-fixed': 'Asset', 'g-investments': 'Asset', 'g-current-assets': 'Asset', 'g-bank': 'Asset', 'g-cash': 'Asset', 'g-debtors': 'Asset', 'g-stock': 'Asset',
  'g-loans-adv': 'Asset', 'g-deposits': 'Asset', 'g-loans': 'Liability', 'g-current-liab': 'Liability', 'g-duties': 'Liability', 'g-creditors': 'Liability',
  'g-provisions': 'Liability', 'g-capital': 'Equity', 'g-reserves': 'Equity', 'g-sales': 'Income', 'g-direct-inc': 'Income', 'g-indirect-inc': 'Income',
  'g-purchase': 'Expense', 'g-direct-exp': 'Expense', 'g-indirect-exp': 'Expense',
}
