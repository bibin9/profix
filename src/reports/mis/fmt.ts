/* Colours and number formats shared by the MIS report screens. */
import { fmtAED, fmtAEDShort, fmtQty } from '../../lib/util'
import { t } from '../../lib/i18n'

/* ---------- colours: one colour per measure, the same on every report ---------- */
export const MEASURE = { net: '#3275CC', gp: '#087F83', cost: '#7054D6', prior: '#B57616', neg: '#B42318', grid: '#D5DEEB', axis: '#52627A' }
export const SERIES = ['#087F83', '#7054D6', '#3275CC', '#B57616']

/* ---------- formats ---------- */
export const pct = (v: number | null | undefined, dp = 1) => (v == null || !Number.isFinite(v) ? t('n/a') : `${(v * 100).toFixed(dp)}%`)
/** Beyond ±500% a margin says more about how small sales were than about profit ("−7429.0%"), so it is not shown as a figure. */
export const MARGIN_CAP = 5
export const marginMeaningful = (v: number | null | undefined): v is number => v != null && Number.isFinite(v) && Math.abs(v) <= MARGIN_CAP
export const NOT_MEANINGFUL = 'Margin not meaningful: sales are very small this period'
/** A margin as a percentage, or a plain sentence when it is too large to mean anything (UX review 11 Dec, problem 4). */
export const marginText = (v: number | null | undefined, dp = 1) => (v == null || !Number.isFinite(v) ? t('n/a') : marginMeaningful(v) ? pct(v, dp) : t(NOT_MEANINGFUL))
/** What a figure means, for its colour: a loss is red, a warning amber, zero grey; the sign is always written too. */
export type Meaning = 'loss' | 'warn' | 'zero' | null
export const meaningOf = (v: number | null | undefined, fav: 'up' | 'down' | 'none' = 'up'): Meaning => (v == null ? null : Math.abs(v) < 0.005 ? 'zero' : fav === 'up' && v < 0 ? 'loss' : null)
export const pp = (v: number | null) => (v == null ? t('n/a') : `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(1)} pp`)
/** Money with a visible sign: negatives as "−AED 1,200.00" so meaning never rests on colour. */
export const money = (v: number | null | undefined) => (v == null ? t('n/a') : v < -0.004 ? `−${fmtAED(-v)}` : fmtAED(v))
export const moneyShort = (v: number | null | undefined) => (v == null ? t('n/a') : v < -0.004 ? `−${fmtAEDShort(-v)}` : fmtAEDShort(v))
export const qty = (v: number) => fmtQty(v)

