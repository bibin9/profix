import { tagline } from '../lib/brand'
import { getLang } from '../lib/i18n'

/** PROfixs mark (the user's logo, 9 Dec): the "ix" of the wordmark on a navy square, the i's dot and the x's rising stroke in
 *  cyan. Used where the full wordmark does not fit (narrow top bar, phone bar, small cards) and as the favicon. */
export function LogoMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="logo-mark">
      <rect width="32" height="32" rx="8" fill="#111b32" />
      <rect x="6.5" y="13" width="4.6" height="13" rx=".6" fill="#f1f5fc" />
      <circle cx="8.8" cy="8.2" r="2.9" fill="#6fd8d8" />
      <polygon points="13,13 17.6,13 26,26 21.4,26" fill="#f1f5fc" />
      <polygon points="13,26 17.6,26 26,13 21.4,13" fill="#6fd8d8" />
    </svg>
  )
}

/**
 * The PROfixs wordmark (the user's logo, 9 Dec; the small "s" since 2 Jan): the letters in the text colour, the i's dot and the rising stroke of the x in
 * the accent. Text takes currentColor; the accent is --wm-accent (teal on light surfaces, cyan on dark ones).
 */
export function Wordmark({ height = 26, className }: { height?: number; className?: string }) {
  return (
    <svg className={['wordmark', className].filter(Boolean).join(' ')} height={height} viewBox="0 0 298 84" role="img" aria-label="PROfixs">
      <text x="0" y="74" fontSize="92" fontWeight="800" textLength="190" lengthAdjust="spacingAndGlyphs" fill="currentColor" style={{ fontFamily: "'Plus Jakarta Sans', system-ui, sans-serif", letterSpacing: '-1px' }}>PROf</text>
      <rect x="196" y="28" width="19" height="46" rx="1.5" fill="currentColor" />
      <circle cx="206" cy="13" r="11.5" fill="var(--wm-accent, #2f8383)" />
      <polygon points="222,28 241,28 273,74 254,74" fill="currentColor" />
      <polygon points="222,74 241,74 273,28 254,28" fill="var(--wm-accent, #2f8383)" />
      <path transform="translate(277 74.4) scale(.5) translate(-278 -75.2)" d="M299 75.2Q291.3 75.2 285.7 71.6Q280 68 278 61.9L287.3 57.5Q289.1 61.2 292.2 63.3Q295.2 65.4 299 65.4Q301.7 65.4 303.1 64.3Q304.6 63.2 304.6 61.3Q304.6 60.3 304.1 59.5Q303.6 58.8 302.5 58.2Q301.5 57.6 300 57.2L292.1 55Q286.4 53.4 283.3 49.8Q280.3 46.2 280.3 41.2Q280.3 36.9 282.5 33.7Q284.7 30.5 288.7 28.6Q292.7 26.8 297.9 26.8Q304.7 26.8 309.8 30Q314.9 33.2 317.1 38.9L307.6 43.4Q306.6 40.5 303.9 38.7Q301.3 37 297.9 37Q295.4 37 294 38Q292.6 39 292.6 40.8Q292.6 41.7 293.1 42.5Q293.6 43.3 294.8 43.9Q295.9 44.5 297.6 45L305 47.2Q310.8 48.9 313.8 52.3Q316.9 55.8 316.9 60.8Q316.9 65.1 314.6 68.3Q312.4 71.5 308.4 73.4Q304.4 75.2 299 75.2Z" fill="currentColor" />
    </svg>
  )
}

/** The tagline as one small quiet line under the logo. */
export function Tagline() {
  return <span className="brand-tag" data-testid="brand-tagline">{tagline(getLang())}</span>
}

export type ArtName = 'empty' | 'lock' | 'search' | 'welcome' | 'warehouse' | 'bell' | 'enquiry' | 'quote' | 'receipt' | 'payroll' | 'tasks'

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
    /* 11 Dec request (graphics): empty lists show a picture of what will be there, as Payroll already does */
    case 'enquiry': return (
      <svg {...common}>{floor}
        <path d="M30 30h78a10 10 0 0 1 10 10v34a10 10 0 0 1-10 10H62l-16 14V84H30a10 10 0 0 1-10-10V40a10 10 0 0 1 10-10z" className="art-card" />
        <rect x="34" y="44" width="56" height="6" rx="3" className="art-line" /><rect x="34" y="58" width="40" height="6" rx="3" className="art-line" />
        <circle cx="122" cy="34" r="16" className="art-accent" /><path d="M117 30a5 5 0 1 1 7 5c-2 1-2 2-2 4" className="art-white-stroke" strokeWidth="3" fill="none" strokeLinecap="round" /><circle cx="122" cy="43" r="2" className="art-white" />
      </svg>)
    case 'quote': return (
      <svg {...common}>{floor}
        <path d="M44 18h50l20 20v66H44z" className="art-card" /><path d="M94 18v20h20" className="art-soft" />
        <rect x="54" y="48" width="40" height="6" rx="3" className="art-line" /><rect x="54" y="62" width="50" height="6" rx="3" className="art-line" /><rect x="54" y="76" width="30" height="6" rx="3" className="art-line" />
        <path d="M100 74l20-6 10 10-6 20-20-4z" className="art-accent" /><circle cx="114" cy="80" r="3" className="art-white" />
      </svg>)
    case 'receipt': return (
      <svg {...common}>{floor}
        <path d="M46 16h56v86l-7-5-7 5-7-5-7 5-7-5-7 5-7-5-7 5z" className="art-card" />
        <rect x="56" y="30" width="36" height="6" rx="3" className="art-line" /><rect x="56" y="44" width="28" height="6" rx="3" className="art-line" /><rect x="56" y="66" width="36" height="8" rx="4" className="art-accent" />
        <circle cx="118" cy="86" r="15" className="art-accent" /><circle cx="118" cy="86" r="9" className="art-soft" /><circle cx="36" cy="40" r="4" className="art-soft" />
      </svg>)
    case 'payroll': return (
      <svg {...common}>{floor}
        <rect x="26" y="40" width="108" height="62" rx="10" className="art-dark" /><rect x="26" y="40" width="108" height="14" rx="7" className="art-accent" />
        <rect x="96" y="64" width="38" height="22" rx="6" className="art-card" /><circle cx="108" cy="75" r="4" className="art-accent" />
        <circle cx="56" cy="26" r="10" className="art-soft" /><path d="M40 44c2-9 8-13 16-13s14 4 16 13" className="art-soft" />
      </svg>)
    case 'tasks': return (
      <svg {...common}>{floor}
        <rect x="38" y="18" width="84" height="88" rx="10" className="art-card" /><rect x="64" y="12" width="32" height="12" rx="5" className="art-dark" />
        <rect x="50" y="40" width="12" height="12" rx="3" className="art-accent" /><path d="M53 46l3 3 5-6" className="art-white-stroke" strokeWidth="2.5" fill="none" strokeLinecap="round" />
        <rect x="68" y="43" width="42" height="6" rx="3" className="art-line" />
        <rect x="50" y="62" width="12" height="12" rx="3" className="art-soft" /><rect x="68" y="65" width="34" height="6" rx="3" className="art-line" />
        <rect x="50" y="84" width="12" height="12" rx="3" className="art-soft" /><rect x="68" y="87" width="26" height="6" rx="3" className="art-line" />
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
