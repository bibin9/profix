/* Visible 3D on Home (10 Dec), in the same CSS-3D language as the sign-in page: no WebGL, no 3D library.
 * - HomeScene: the PROfixs wordmark standing in 3D over a small isometric floor of stock boxes and rising bars, in the header.
 *   It is a picture, not a chart: it shows no figures. It turns a little toward the pointer.
 * - useCardTilt: the headline cards lean toward the pointer, with a soft light where it is.
 * One pointer listener each, updates batched to one per frame, CSS variables only (no re-render).
 * With reduced motion, or on touch screens, nothing moves. */
import { Box, Logo3D } from '../../components/LoginScene'

/** The picture in the Home header. Decorative only: hidden from screen readers. */
export function HomeScene() {
  return (
    <div className="hd-scene" aria-hidden data-testid="home-scene">
      <div className="hd-scene-logo"><Logo3D height={52} /></div>
      <div className="lv-stage">
        <div className="lv-floor">
          <span className="lv-grid" />
          <Box x={18} y={150} w={54} d={54} h={40} tone="amber" />
          <Box x={76} y={150} w={54} d={54} h={40} tone="amber" />
          <Box x={18} y={96} w={54} d={50} h={40} tone="amber" />
          <Box x={160} y={40} w={26} d={26} h={40} tone="blue" cls="lv-bar b1" />
          <Box x={194} y={40} w={26} d={26} h={66} tone="violet" cls="lv-bar b2" />
          <Box x={228} y={40} w={26} d={26} h={92} tone="teal" cls="lv-bar b3" />
          <Box x={262} y={40} w={26} d={26} h={124} tone="teal" cls="lv-bar b4" />
          <Box x={150} y={130} w={110} d={70} h={58} tone="blue" cls="lv-house" />
          <span className="lv-coin c1" /><span className="lv-coin c2" />
        </div>
      </div>
    </div>
  )
}
