import { t, tf } from './i18n'

/* Waiting times in plain words, for Workflow Studio's Where work waits. */

/** Hours as a person would say them: minutes, hours, or days once there are two of them. `day` is 24, or the hours of a working day. */
export function waitWords(hours: number, day: number): string {
  const min = Math.round(hours * 60)
  if (min < 1) return t('no wait')
  if (min < 60) return min === 1 ? t('1 minute') : tf('{n} minutes', { n: min })
  if (hours < 2 * day) { const h = Math.round(hours); return h === 1 ? t('1 hour') : tf('{n} hours', { n: h }) }
  return tf(day === 24 ? '{n} days' : '{n} working days', { n: Math.round(hours / day) })
}

interface Fig { count: number; usual: number | null }
/** Fewer than three documents say little, so nothing is concluded from them. */
export const enough = (f: Fig) => f.count >= 3

/** Faster or slower than the time before; nothing when either side has too few documents to tell. */
export function changeWords(now: Fig, before: Fig, day: number): { way: 'faster' | 'slower' | 'same'; text: string } | null {
  if (!enough(now) || !enough(before)) return null
  const d = now.usual! - before.usual!, much = Math.abs(d)
  if (much < 0.5 || much < 0.1 * Math.max(now.usual!, before.usual!)) return { way: 'same', text: t('about the same as before') }
  return d < 0 ? { way: 'faster', text: tf('{time} faster than before', { time: waitWords(much, day) }) } : { way: 'slower', text: tf('{time} slower than before', { time: waitWords(much, day) }) }
}
