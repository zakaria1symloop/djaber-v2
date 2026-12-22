// Vitrine drawings (15-vitrine §2): network glyphs, the Djaber mark and the two example products. Inline SVG, colours
// from the design tokens only, nothing to download.
import type { SVGProps } from 'react';
import type { Platform, SceneId } from './scenes';

type P = SVGProps<SVGSVGElement>;

function MessengerGlyph(p: P) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden {...p}>
      <path
        fillRule="evenodd"
        d="M12 2.5c-5.5 0-9.7 4-9.7 9.1 0 2.8 1.2 5.2 3.2 6.8v3.1l2.9-1.6c1.1.3 2.3.5 3.6.5 5.5 0 9.7-4 9.7-8.8s-4.2-9.1-9.7-9.1ZM5.9 14.6l4.2-4.7 2.7 2.2 5.3-3.1-4.2 4.7-2.7-2.2-5.3 3.1Z"
        fill="currentColor"
      />
    </svg>
  );
}
function InstagramGlyph(p: P) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden {...p}>
      <rect x="3" y="3" width="18" height="18" rx="5.2" />
      <circle cx="12" cy="12" r="4.1" />
      <circle cx="17.1" cy="6.9" r="1.2" fill="currentColor" stroke="none" />
    </svg>
  );
}
export const PlatformGlyph = ({ platform, ...p }: P & { platform: Platform }) => (platform === 'messenger' ? <MessengerGlyph {...p} /> : <InstagramGlyph {...p} />);

/** The logo mark (three nodes in a circle), without its outer ring: the hub draws its own. */
export function DjaberNodes(p: P) {
  return (
    <svg viewBox="8 7.5 14 13.5" fill="none" aria-hidden {...p}>
      <path d="M15 10 10.5 18.5h9L15 10Z" stroke="currentColor" strokeWidth="1.1" />
      <circle cx="15" cy="10" r="1.9" fill="currentColor" />
      <circle cx="10.5" cy="18.5" r="1.9" fill="currentColor" />
      <circle cx="19.5" cy="18.5" r="1.9" fill="currentColor" />
    </svg>
  );
}

const shade = (token: string, ink: number) => `color-mix(in oklab, var(${token}), var(--ink-base) ${ink}%)`;

function Dress(p: P) {
  return (
    <svg viewBox="0 0 96 96" aria-hidden {...p}>
      <rect width="96" height="96" fill={shade('--accent-money', 82)} />
      <path d="M33 8v3M63 8v3" stroke={shade('--accent-money', 30)} strokeWidth="2.4" strokeLinecap="round" />
      <path d="M33 10c2 9 7 13 15 13s13-4 15-13l5 2c2 10-1 18-6 25 1 3 2 6 3 8 8 14 14 26 17 38-9 5-20 7-34 7s-25-2-34-7c3-12 9-24 17-38 1-2 2-5 3-8-5-7-8-15-6-25l5-2Z" fill={shade('--accent-money', 18)} />
      <path d="M34 37h28l3 8H31l3-8Z" fill={shade('--accent-money', 48)} />
      <path d="M41 46c-3 13-7 27-13 41M48 46v43M55 46c3 13 7 27 13 41" stroke={shade('--accent-money', 42)} strokeWidth="1.6" fill="none" strokeLinecap="round" />
    </svg>
  );
}
function Serum(p: P) {
  return (
    <svg viewBox="0 0 96 96" aria-hidden {...p}>
      <rect width="96" height="96" fill={shade('--accent-orders', 82)} />
      <rect x="42" y="8" width="12" height="15" rx="5" fill={shade('--accent-orders', 55)} />
      <rect x="38" y="21" width="20" height="13" rx="2" fill={shade('--accent-orders', 40)} />
      <path d="M35 34h26c5 0 8 4 8 9v37c0 5-3 8-8 8H35c-5 0-8-3-8-8V43c0-5 3-9 8-9Z" fill={shade('--accent-orders', 12)} />
      <path d="M27 56c7-4 14 3 21 0s14-3 21 0v24c0 5-3 8-8 8H35c-5 0-8-3-8-8V56Z" fill={shade('--accent-orders', 34)} />
      <path d="M34 42v34" stroke="var(--text-primary)" strokeOpacity=".5" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}
export const ProductPicture = ({ scene, ...p }: P & { scene: SceneId }) => (scene === 'fashion' ? <Dress {...p} /> : <Serum {...p} />);
