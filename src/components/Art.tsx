import { chart } from '../lib/theme'

/** PROfix mark: a bold "P" with a check stroke (see lib/brand.ts for the printed version). Follows the theme colour. */
export function LogoMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="logo-mark">
      <defs>
        <linearGradient id="pfxmark" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={chart.light} /><stop offset="1" stopColor={chart.accent} /></linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill="url(#pfxmark)" />
      <path d="M10.5 24.5V7.8h6a5.2 5.2 0 0 1 0 10.4h-6" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M16.4 22.6l2.7 2.7 5.6-6.4" fill="none" stroke={chart.logoLine} strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/**
 * The PROfix wordmark (the user's logo, 9 Dec): "PROfi" in the text colour, the i's dot and the rising stroke of the x in
 * the accent. Text takes currentColor; the accent is --wm-accent (teal on light surfaces, cyan on dark ones).
 */
export function Wordmark({ height = 26, className }: { height?: number; className?: string }) {
  return (
    <svg className={['wordmark', className].filter(Boolean).join(' ')} height={height} viewBox="0 0 274 84" role="img" aria-label="PROfix">
      <text x="0" y="74" fontSize="92" fontWeight="800" textLength="190" lengthAdjust="spacingAndGlyphs" fill="currentColor" style={{ fontFamily: "'Plus Jakarta Sans', system-ui, sans-serif", letterSpacing: '-1px' }}>PROf</text>
      <rect x="196" y="28" width="19" height="46" rx="1.5" fill="currentColor" />
      <circle cx="206" cy="13" r="11.5" fill="var(--wm-accent, #2f8383)" />
      <polygon points="222,28 241,28 273,74 254,74" fill="currentColor" />
      <polygon points="222,74 241,74 273,28 254,28" fill="var(--wm-accent, #2f8383)" />
    </svg>
  )
}

export type ArtName = 'empty' | 'lock' | 'search' | 'welcome' | 'warehouse' | 'bell'

/** Small original illustrations drawn with theme colours, so they follow the theme and dark mode. */
export function Art({ name, size = 132 }: { name: ArtName; size?: number }) {
  const common = { width: size, height: size * 0.75, viewBox: '0 0 160 120', 'aria-hidden': true as const, className: `art art-${name}` }
  const floor = <ellipse cx="80" cy="108" rx="62" ry="7" className="art-shadow" />
  switch (name) {
    case 'lock': return (
      <svg {...common}>{floor}
        <rect x="46" y="22" width="68" height="78" rx="10" className="art-card" />
        <path d="M68 58v-8a12 12 0 0 1 24 0v8" className="art-stroke" fill="none" strokeWidth="5" strokeLinecap="round" />
        <rect x="60" y="56" width="40" height="30" rx="6" className="art-accent" />
        <circle cx="80" cy="69" r="4" className="art-white" /><rect x="78.5" y="70" width="3" height="8" rx="1.5" className="art-white" />
        <circle cx="122" cy="30" r="5" className="art-soft" /><circle cx="36" cy="44" r="3.5" className="art-soft" />
      </svg>)
    case 'search': return (
      <svg {...common}>{floor}
        <rect x="30" y="26" width="76" height="70" rx="9" className="art-card" />
        <rect x="40" y="38" width="44" height="6" rx="3" className="art-line" /><rect x="40" y="52" width="56" height="6" rx="3" className="art-line" /><rect x="40" y="66" width="34" height="6" rx="3" className="art-line" />
        <circle cx="106" cy="68" r="17" className="art-glass" strokeWidth="6" />
        <path d="M118 80l14 14" className="art-stroke" strokeWidth="8" strokeLinecap="round" />
      </svg>)
    case 'bell': return (
      <svg {...common}>{floor}
        <path d="M80 26c-15 0-24 11-24 25v18l-8 12h64l-8-12V51c0-14-9-25-24-25z" className="art-accent" />
        <circle cx="80" cy="89" r="7" className="art-dark" /><circle cx="80" cy="22" r="4" className="art-dark" />
        <path d="M114 36c5 5 7 11 7 18M46 36c-5 5-7 11-7 18" className="art-stroke" strokeWidth="4" fill="none" strokeLinecap="round" />
      </svg>)
    case 'welcome': return (
      <svg {...common}>{floor}
        <rect x="22" y="24" width="116" height="76" rx="10" className="art-card" />
        <rect x="22" y="24" width="116" height="14" rx="7" className="art-dark" />
        <rect x="34" y="50" width="26" height="18" rx="4" className="art-soft" /><rect x="66" y="50" width="26" height="18" rx="4" className="art-soft" /><rect x="98" y="50" width="28" height="18" rx="4" className="art-accent" />
        <rect x="34" y="78" width="8" height="12" rx="2" className="art-accent" /><rect x="46" y="72" width="8" height="18" rx="2" className="art-accent" /><rect x="58" y="82" width="8" height="8" rx="2" className="art-accent" /><rect x="70" y="68" width="8" height="22" rx="2" className="art-dark" />
        <path d="M88 86c8-10 16-10 24 0s16 10 22 0" className="art-stroke" strokeWidth="4" fill="none" strokeLinecap="round" />
        <circle cx="136" cy="18" r="6" className="art-accent" /><path d="M136 12v-4M142 18h4M136 24v4M130 18h-4" className="art-stroke" strokeWidth="2" strokeLinecap="round" />
      </svg>)
    case 'warehouse': return (
      <svg {...common}>{floor}
        <path d="M22 50 80 22l58 28v56H22z" className="art-card" />
        <path d="M22 50 80 22l58 28" className="art-stroke" strokeWidth="5" fill="none" strokeLinejoin="round" />
        <rect x="52" y="62" width="56" height="44" rx="3" className="art-dark" />
        <rect x="58" y="80" width="20" height="16" rx="2" className="art-accent" /><rect x="82" y="80" width="20" height="16" rx="2" className="art-soft" /><rect x="70" y="66" width="20" height="13" rx="2" className="art-soft" />
        <path d="M2 112c10-6 20-6 30 0s20 6 30 0 20-6 30 0 20 6 30 0 20-6 36 0" className="art-stroke" strokeWidth="3" fill="none" strokeLinecap="round" />
      </svg>)
    default: return (
      <svg {...common}>{floor}
        <path d="M40 52 80 36l40 16v40l-40 16-40-16z" className="art-card" />
        <path d="M40 52l40 16 40-16M80 68v40" className="art-stroke" strokeWidth="3" fill="none" strokeLinejoin="round" />
        <path d="M60 44l40 16v10" className="art-accent-stroke" strokeWidth="6" fill="none" />
        <circle cx="122" cy="28" r="5" className="art-soft" /><circle cx="34" cy="34" r="3.5" className="art-accent" /><circle cx="130" cy="72" r="3" className="art-accent" />
      </svg>)
  }
}
