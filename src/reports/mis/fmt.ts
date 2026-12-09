/* Colours and number formats shared by the MIS report screens. */
import { fmtAED, fmtAEDShort, fmtQty } from '../../lib/util'
import { t } from '../../lib/i18n'

/* ---------- colours: one colour per measure, the same on every report ---------- */
export const MEASURE = { net: '#3275CC', gp: '#087F83', cost: '#7054D6', prior: '#B57616', neg: '#B42318', grid: '#D5DEEB', axis: '#52627A' }
export const SERIES = ['#087F83', '#7054D6', '#3275CC', '#B57616']

/* ---------- formats ---------- */
export const pct = (v: number | null | undefined, dp = 1) => (v == null || !Number.isFinite(v) ? t('n/a') : `${(v * 100).toFixed(dp)}%`)
export const pp = (v: number | null) => (v == null ? t('n/a') : `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(1)} pp`)
/** Money with a visible sign: negatives as "−AED 1,200.00" so meaning never rests on colour. */
export const money = (v: number | null | undefined) => (v == null ? t('n/a') : v < -0.004 ? `−${fmtAED(-v)}` : fmtAED(v))
export const moneyShort = (v: number | null | undefined) => (v == null ? t('n/a') : v < -0.004 ? `−${fmtAEDShort(-v)}` : fmtAEDShort(v))
export const qty = (v: number) => fmtQty(v)

