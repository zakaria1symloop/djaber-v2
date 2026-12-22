// Vitrine section 2: the photos of the example posts, drawn in greys (15-vitrine §1). Inline SVG, nothing to download.
import type { ReactNode, SVGProps } from 'react';
import { DressShape, ink } from './glyphs';
import type { PostId } from './posts';

const line = (n: number, w = 1.4) => ({ stroke: ink(n), strokeWidth: w, fill: 'none', strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const });

const PICTURES: Record<PostId, { bg: number; art: ReactNode }> = {
  dress: {
    bg: 76,
    art: (
      <>
        <path d="M60 9c0-2 3-2 3-4.500S58 1 57.5 3.500M60 9 47 16h26L60 9Z" {...line(30, 1.3)} />
        <path d="M51 15c0 6-2 9-1 15 1 6-1 11-4 18-4 9-6 18-7 27h42c-1-9-3-18-7-27-3-7-5-12-4-18 1-6-1-9-1-15-3 4-6 5-9 5s-6-1-9-5Z" fill={ink(12)} />
        <path d="M50 30c6 2 14 2 20 0" {...line(38)} />
        <path d="M55 36c-2 13-6 25-9 39M61 36c0 14 1 26 1 39M66 36c3 12 6 24 9 39" {...line(28)} />
      </>
    ),
  },
  bag: {
    bg: 14,
    art: (
      <>
        <path d="M47 32v-5c0-9 5-14 13-14s13 5 13 14v5" {...line(88, 3.4)} />
        <path d="M37 31h46l6 34c.500 3-1.5 5-4.5 5h-49c-3 0-5-2-4.5-5l6-34Z" fill={ink(90)} />
        <path d="M37 31h46l2.5 14c-7 5-16 7-25.5 7s-18.5-2-25.5-7L37 31Z" fill={ink(76)} />
        <rect x="55.5" y="46" width="9" height="10" rx="2" fill={ink(22)} />
        <path d="M60 50v2.5" {...line(80, 1.6)} />
      </>
    ),
  },
  greeting: {
    bg: 90,
    art: (
      <>
        <path d="M63 16a22 22 0 1 0 17 33 18 18 0 1 1-17-33Z" fill={ink(10)} />
        <path d="m82 22 1.8 4.200L88 28l-4.2 1.800L82 34l-1.8-4.200L76 28l4.2-1.800L82 22Z" fill={ink(10)} />
        <circle cx="28" cy="20" r="1.2" fill={ink(40)} />
        <circle cx="98" cy="50" r="1.2" fill={ink(40)} />
        <circle cx="22" cy="52" r="1.6" fill={ink(40)} />
        <circle cx="96" cy="14" r="1.4" fill={ink(40)} />
      </>
    ),
  },
  sneakers: {
    bg: 58,
    art: (
      <>
        <path d="M27 54c-3-8-2-17 1-25 4 4 11 4 15-1 4 5 8 9 14 12l19 6c10 2 17 4 18 10H27v-2Z" fill={ink(3)} />
        <path d="M28 29c4 4 11 4 15-1l3 4c-5 6-13 7-19 4l1-7Z" fill={ink(20)} />
        <path d="M76 46c10 2 17 4 18 10H74c-1-4 0-8 2-10Z" fill={ink(12)} />
        <path d="m49 41 5-5M55 45l5-5M61 48l5-5" {...line(48, 1.8)} />
        <path d="M40 54c1-6 5-9 11-10" {...line(30, 1.6)} />
        <path d="M25 55h70c3 0 4 2 3.5 4.500C98 63 95 64 92 64H32c-5 0-8-3-7-9Z" fill={ink(16)} />
        <path d="M27 60h70" {...line(36)} />
      </>
    ),
  },
  scarf: {
    bg: 22,
    art: (
      <>
        <path d="M34 47h54v16H34a8 8 0 0 1 0-16Z" fill={ink(86)} />
        <path d="M32 32h52a7.5 7.5 0 0 1 0 15H32V32Z" fill={ink(4)} />
        <path d="M36 17h50v15H36a7.5 7.5 0 0 1 0-15Z" fill={ink(56)} />
        <path d="M36 24.500h50M32 39.500h52M34 55h54" {...line(40, 1.1)} />
        <path d="M88 48v14M90.5 49v12M86 18v13M88.5 19v11" {...line(66, 1.2)} />
      </>
    ),
  },
  leila: {
    bg: 14,
    art: (
      <g transform="translate(22.5 0) scale(.78)">
        <DressShape />
      </g>
    ),
  },
  glasses: {
    bg: 34,
    art: (
      <>
        <path d="M24 34 13 27M96 34l11-7" {...line(92, 3)} />
        <path d="M54 37c4-4 8-4 12 0" {...line(92, 3)} />
        <path d="M23 31h32c1 13-4 24-16 24S22 44 23 31ZM65 31h32c1 13-4 24-16 24S64 44 65 31Z" fill={ink(92)} />
        <path d="m30 44 9-9M34 48l12-12M72 44l9-9M76 48l12-12" {...line(62, 1.8)} />
      </>
    ),
  },
  tracksuit: {
    bg: 8,
    art: (
      <>
        <path d="M27 24l11-6h16l11 6 5 25-8 2-4-13v27H34V38l-4 13-8-2 5-25Z" fill={ink(48)} />
        <path d="M37 19c0-10 18-10 18 0-2 6-16 6-18 0Z" fill={ink(64)} />
        <path d="M44 23v9M48 23v9" {...line(12, 1.5)} />
        <path d="M39 47h14l4 10H35l4-10Z" fill={ink(58)} />
        <path d="M77 16h22l5 53h-11l-5-34-5 34H72l5-53Z" fill={ink(48)} />
        <path d="M77 16h22l.500 5h-23l.500-5Z" fill={ink(64)} />
      </>
    ),
  },
};

export function PostPicture({ id, ...p }: SVGProps<SVGSVGElement> & { id: PostId }) {
  const { bg, art } = PICTURES[id];
  return (
    <svg viewBox="0 0 120 75" preserveAspectRatio="xMidYMid slice" aria-hidden {...p}>
      <rect width="120" height="75" fill={ink(bg)} />
      {art}
    </svg>
  );
}
