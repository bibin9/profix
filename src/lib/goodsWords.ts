import { getLang, t } from './i18n'

/**
 * Round 8 item 10: "Receipt" on the purchase side is goods coming in, not money. In Arabic the word alone reads as سند قبض
 * (a receipt for money), so a goods receipt says إيصال استلام wherever the screen means goods: the purchase stepper's
 * Receipt step, the goods-received list and the delivery receipts a customer signs. English is unchanged.
 */
export const GOODS_AR: Record<string, string> = {
  Receipt: 'إيصال استلام',
}
export function tGoods(s: string): string {
  return getLang() === 'ar' ? GOODS_AR[s] ?? t(s) : s
}
