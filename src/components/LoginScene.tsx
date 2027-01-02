import { useEffect, useRef } from 'react'
import { BadgeCheck, TrendingUp } from 'lucide-react'
import { Wordmark } from './Art'

/** The PROfixs wordmark standing in 3D: a few stacked layers give it depth, and it floats and turns gently. */
export function Logo3D({ height = 64 }: { height?: number }) {
  return (
    <span className="lv-logo3d" data-testid="login-logo-3d">
      <span className="lv-logo3d-in">
        {[4, 3, 2, 1].map(i => <span key={i} className="lv-logo3d-layer" style={{ ['--z' as string]: i }} aria-hidden><Wordmark height={height} /></span>)}
        <span className="lv-logo3d-face"><Wordmark height={height} /></span>
      </span>
    </span>
  )
}

/** A box drawn from three faces (top, front, side) on the tilted floor of the scene. Sizes are in px. */
export function Box({ x, y, w, d, h, tone, cls = '' }: { x: number; y: number; w: number; d: number; h: number; tone: 'teal' | 'violet' | 'blue' | 'amber'; cls?: string }) {
  const s = { ['--x' as string]: `${x}px`, ['--y' as string]: `${y}px`, ['--w' as string]: `${w}px`, ['--d' as string]: `${d}px`, ['--h' as string]: `${h}px` }
  return (
    <span className={`lv-box lv-${tone} ${cls}`} style={s} aria-hidden>
      <span className="lv-f lv-top" /><span className="lv-f lv-front" /><span className="lv-f lv-side" />
    </span>
  )
}

/**
 * The 3D picture on the sign-in page: a tilted floor with stock boxes, a growing bar chart and floating cards for an invoice
 * and a stock receipt. CSS 3D only (no WebGL, no 3D library). It follows the pointer a little; with reduced motion it stays still.
 */
export function LoginScene({ ar }: { ar: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof window === 'undefined' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const host = el.closest('.login-brand') as HTMLElement | null
    if (!host) return
    let raf = 0
    const move = (e: PointerEvent) => {
      const r = host.getBoundingClientRect()
      const px = (e.clientX - r.left) / r.width - 0.5, py = (e.clientY - r.top) / r.height - 0.5
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => { host.style.setProperty('--tx', px.toFixed(3)); host.style.setProperty('--ty', py.toFixed(3)) })
    }
    const leave = () => { host.style.setProperty('--tx', '0'); host.style.setProperty('--ty', '0') }
    host.addEventListener('pointermove', move)
    host.addEventListener('pointerleave', leave)
    return () => { cancelAnimationFrame(raf); host.removeEventListener('pointermove', move); host.removeEventListener('pointerleave', leave) }
  }, [])
  return (
    <div className="lv-scene" ref={ref} data-testid="login-scene" aria-hidden>
      <div className="lv-stage">
        <div className="lv-floor">
          <span className="lv-grid" />
          {/* stock: a small pallet of boxes */}
          <Box x={18} y={150} w={54} d={54} h={40} tone="amber" />
          <Box x={76} y={150} w={54} d={54} h={40} tone="amber" />
          <Box x={18} y={96} w={54} d={50} h={40} tone="amber" />
          <Box x={30} y={110} w={48} d={44} h={34} tone="amber" cls="lv-stack2" />
          {/* bar chart: growing sales */}
          <Box x={160} y={40} w={26} d={26} h={40} tone="blue" cls="lv-bar b1" />
          <Box x={194} y={40} w={26} d={26} h={66} tone="violet" cls="lv-bar b2" />
          <Box x={228} y={40} w={26} d={26} h={92} tone="teal" cls="lv-bar b3" />
          <Box x={262} y={40} w={26} d={26} h={124} tone="teal" cls="lv-bar b4" />
          {/* the building: a warehouse block */}
          <Box x={150} y={130} w={110} d={70} h={58} tone="blue" cls="lv-house" />
          <span className="lv-coin c1" /><span className="lv-coin c2" />
        </div>
      </div>
      <div className="lv-card lv-card-inv">
        <span className="lv-card-ico"><BadgeCheck size={16} /></span>
        <span><small>{ar ? 'فاتورة ضريبية' : 'Tax invoice'}</small><b>{ar ? 'مدفوعة' : 'Paid'}</b></span>
      </div>
      <div className="lv-card lv-card-grow">
        <span className="lv-card-ico v"><TrendingUp size={16} /></span>
        <span><small>{ar ? 'المخزون' : 'Stock'}</small><b>{ar ? 'محدّث في كل الفروع' : 'Live in every branch'}</b></span>
      </div>
    </div>
  )
}

/** A small isometric cube drawn in SVG (three shaded faces), used as floating decoration beside the sign-in card. */
export function IsoCube({ size = 64, tone = 'violet', className = '' }: { size?: number; tone?: 'violet' | 'teal' | 'amber'; className?: string }) {
  const c = { violet: ['#c9bcff', '#8a70ee', '#5b43c4'], teal: ['#86f0ea', '#2bb3b1', '#0d7375'], amber: ['#f8d797', '#d9a44a', '#a46a14'] }[tone]
  return (
    <svg className={`lv-iso ${className}`} width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <polygon points="32,4 58,18 32,32 6,18" fill={c[0]} />
      <polygon points="6,18 32,32 32,60 6,46" fill={c[1]} />
      <polygon points="58,18 32,32 32,60 58,46" fill={c[2]} />
    </svg>
  )
}
