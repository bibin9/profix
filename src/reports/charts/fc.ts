/* The shared colours and number formats of the page charts (four charts, 12 Dec). */
import { fmtAED, fmtAEDShort } from '../../lib/util'

/** Metric colours shared with Home and the MIS screens; the CSS variables switch to the dark-mode steps. */
export const FC = { blue: 'var(--fc-blue)', amber: 'var(--fc-amber)', teal: 'var(--fc-teal)', low: 'var(--fc-low)', grid: 'var(--fc-grid)', axis: 'var(--fc-axis)', ok: 'var(--fc-ok)' }
export const fcTick = { fontSize: 12, fill: 'var(--fc-axis)' }
export const fcMoney = (v: number) => (v < -0.004 ? `−${fmtAED(-v)}` : fmtAED(v))
export const fcShort = (v: number) => (v < -0.004 ? `−${fmtAEDShort(-v)}` : fmtAEDShort(v))
/** Axis numbers without the currency, which the card names once. */
export const fcAxisNum = (v: number) => { const a = Math.abs(v), sg = v < 0 ? '−' : ''; return a >= 1e6 ? `${sg}${+(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${sg}${+(a / 1e3).toFixed(a >= 1e4 ? 0 : 1)}K` : `${sg}${Math.round(a)}` }

