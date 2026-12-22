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
/** For posts: a Facebook page publishes on Facebook, its messages arrive on Messenger. */
export function FacebookGlyph(p: P) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden {...p}>
      <path
        fillRule="evenodd"
        d="M12 2.3a9.7 9.7 0 0 0-1.6 19.3v-6.8H8v-2.8h2.4V9.9c0-2.5 1.4-3.8 3.6-3.8 1 0 2.1.2 2.1.2v2.4h-1.2c-1.2 0-1.5.7-1.5 1.5V12h2.6l-.4 2.8h-2.2v6.8A9.7 9.7 0 0 0 12 2.3Z"
        fill="currentColor"
      />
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

/** Greys between the two brand colours: 0 = white, 100 = black. */
export const ink = (n: number) => `color-mix(in oklab, var(--text-primary), var(--ink-base) ${n}%)`;

/** The « Robe Leïla » of the examples, on a 96 × 96 drawing, without its background. */
export const DressShape = () => (
  <>
    <path d="M36 9v4M60 9v4" stroke={ink(88)} strokeWidth="2.6" strokeLinecap="round" />
    <path d="M36 12c2 8 6 11 12 11s10-3 12-11l5 2c1 9-1 16-5 22 0 3 1 6 3 9 7 12 12 24 14 37-8 5-17 7-29 7s-21-2-29-7c2-13 7-25 14-37 2-3 3-6 3-9-4-6-6-13-5-22l5-2Z" fill={ink(88)} />
    <path d="M36 36h24l2 7H34l2-7Z" fill={ink(66)} />
    <path d="M42 45c-3 13-7 27-12 40M48 45v43M54 45c3 13 7 27 12 40" stroke={ink(68)} strokeWidth="1.5" fill="none" strokeLinecap="round" />
  </>
);
function Dress(p: P) {
  return (
    <svg viewBox="0 0 96 96" aria-hidden {...p}>
      <rect width="96" height="96" fill={ink(14)} />
      <DressShape />
    </svg>
  );
}
function Serum(p: P) {
  return (
    <svg viewBox="0 0 96 96" aria-hidden {...p}>
      <rect width="96" height="96" fill={ink(14)} />
      <rect x="42" y="8" width="12" height="15" rx="5" fill={ink(88)} />
      <rect x="38" y="21" width="20" height="13" rx="2" fill={ink(74)} />
      <path d="M36 34h24c5 0 8 4 8 9v37c0 5-3 8-8 8H36c-5 0-8-3-8-8V43c0-5 3-9 8-9Z" fill={ink(40)} />
      <path d="M28 54c7-4 13 3 20 0s13-3 20 0v26c0 5-3 8-8 8H36c-5 0-8-3-8-8V54Z" fill={ink(62)} />
      <rect x="35" y="58" width="26" height="18" rx="2" fill={ink(6)} />
      <path d="M40 64h16M40 70h10" stroke={ink(74)} strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
export const ProductPicture = ({ scene, ...p }: P & { scene: SceneId }) => (scene === 'fashion' ? <Dress {...p} /> : <Serum {...p} />);
