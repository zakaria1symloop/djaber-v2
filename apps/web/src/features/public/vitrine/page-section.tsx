'use client';
// Vitrine, section 2 — « Votre page devient votre boutique » (15-vitrine §3; features CHN-01, CHN-07, CHN-08, AGT-03).
// One scene cut in two: the page on black, the shop on white. The posts pass slowly from one to the other; on the line,
// each becomes the product found in it, with the same photo. It moves only while it is on screen, can be paused
// (WCAG 2.2.2) and stands still with reduced motion. Screen readers get one sentence instead of the drawing.
import { formatNumber } from '@djaber/shared';
import { Ltr, cn } from '@djaber/ui';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { DjaberNodes, FacebookGlyph, PlatformGlyph } from './glyphs';
import s from './page-section.module.css';
import { DetailedFacts, SceneButton, VitrineSection } from './parts';
import bag from './photos/bag.webp';
import cream from './photos/cream.webp';
import bracelet from './photos/bracelet.webp';
import glasses from './photos/glasses.webp';
import perfume from './photos/perfume.webp';
import watch from './photos/watch.webp';
import { PAGE_FIGURES, POSTS, captionParts, type Network, type Post } from './posts';

const K = 'public.vitrine.page';
const PHOTOS = { bag, cream, bracelet, glasses, perfume, watch };
const HEAD = 'flex h-[68px] flex-col justify-center ps-3 pe-1 md:px-6';
const COPIES = [0, 1, 2];

const NetworkGlyph = ({ network, className }: { network: Network; className: string }) => (network === 'facebook' ? <FacebookGlyph className={className} /> : <PlatformGlyph platform="instagram" className={className} />);
const Photo = ({ post, className }: { post: Post; className?: string }) => <img src={PHOTOS[post.id].src} alt="" width={640} height={800} loading="lazy" decoding="async" draggable={false} className={cn('aspect-[4/5] w-full rounded-[10px] object-cover', className)} />;

function PostCard({ post }: { post: Post }) {
  const t = useT();
  return (
    <>
      <div className="flex h-10 items-start justify-between gap-2 text-[13px] text-text-secondary">
        <span className="truncate">{t(`${K}.network.${post.network}`)}</span>
        <NetworkGlyph network={post.network} className="mt-0.5 size-4 shrink-0" />
      </div>
      <Photo post={post} className="opacity-70" />
      <p lang={post.lang} dir={post.lang === 'ar' ? 'rtl' : 'ltr'} className={cn('mt-3.5 text-[14px] leading-normal text-text-secondary md:text-[15px]', post.lang === 'ar' && '[font-family:var(--font-arabic)]')}>
        {captionParts(t(`${K}.post.${post.id}`)).map((p, i) => (
          <span key={i} className={cn(p.found && 'font-medium text-text-primary')}>
            {p.text}
          </span>
        ))}
      </p>
    </>
  );
}

function ProductCard({ post }: { post: Post }) {
  const t = useT();
  return (
    <>
      <p className="h-10 truncate text-[13px] text-ink-base/65">{t(`${K}.category.${post.id}`)}</p>
      <Photo post={post} />
      <p className="mt-3.5 truncate text-[15px] font-medium leading-snug md:text-[16px]">{t(`${K}.product.${post.id}`)}</p>
      <p className="mt-1 text-[17px] font-semibold leading-snug md:text-[20px]">
        {post.price === null ? <span className="text-[14px] font-normal text-ink-base/65 underline decoration-ink-base/40 underline-offset-4 md:text-[15px]">{t(`${K}.noPrice`)}</span> : <Ltr className="tabular-nums">{`${formatNumber(post.price)} DA`}</Ltr>}
      </p>
    </>
  );
}

const Strip = ({ Card }: { Card: typeof PostCard }) => (
  <ul className={s.strip}>
    {COPIES.flatMap((c) =>
      POSTS.map((p) => (
        <li key={`${c}-${p.id}`} className={s.card}>
          <Card post={p} />
        </li>
      )),
    )}
  </ul>
);

export function PageSection() {
  const t = useT();
  const stage = useRef<HTMLElement>(null);
  const [playing, setPlaying] = useState(true);
  const [onScreen, setOnScreen] = useState(false);
  useEffect(() => {
    if (!stage.current) return;
    const io = new IntersectionObserver(([e]) => setOnScreen(!!e?.isIntersecting), { rootMargin: '-60px 0px' });
    io.observe(stage.current);
    return () => io.disconnect();
  }, []);
  const figure = (key: keyof typeof PAGE_FIGURES) => ({ key, value: <Ltr className="tabular-nums">{formatNumber(PAGE_FIGURES[key])}</Ltr> });
  const text = (fact: string, key: string) => ({ key, value: t(`${K}.fact.${fact}.${key}.value`) });
  return (
    <VitrineSection id="page" title={t(`${K}.title`)} text={t(`${K}.text`)}>
      <figure
        ref={stage}
        className={cn('relative m-0 grid grid-cols-2 overflow-hidden rounded-[20px] border border-line-edge', s.stage, playing && onScreen && s.moving)}
        data-testid="page-stage"
        data-moving={playing && onScreen}
      >
        <figcaption className="sr-only">{t(`${K}.description`)}</figcaption>
        <div aria-hidden className={cn('min-w-0 bg-ink-surface', s.page)}>
          <div className={cn(HEAD, 'border-b border-line-hairline')}>
            <p className="truncate text-[15px] font-medium">{t('public.hero.shop.fashion')}</p>
            <p className="truncate text-[13px] text-text-secondary">{t(`${K}.networks`)}</p>
          </div>
          <div className={s.track}>
            <Strip Card={PostCard} />
          </div>
        </div>
        <div aria-hidden className={cn('min-w-0 bg-text-primary text-ink-base', s.shop)}>
          <div className={cn(HEAD, 'border-b border-ink-base/10 ps-7 md:ps-10')}>
            <p className="truncate text-[15px] font-medium">{t(`${K}.shop`)}</p>
            <p className="truncate text-[13px] text-ink-base/65">{t(`${K}.shopNote`)}</p>
          </div>
          <div className={s.track}>
            <Strip Card={ProductCard} />
          </div>
        </div>
        <span aria-hidden className="absolute inset-x-0 top-[68px] mx-auto flex size-10 -translate-y-1/2 md:size-12 items-center justify-center rounded-full border border-line-lit bg-ink-base text-text-primary">
          <DjaberNodes className="size-5 md:size-6" />
        </span>
      </figure>
      <div className="flex min-h-10 items-center justify-between gap-4 pb-12 pt-4 md:pb-16">
        <p className="text-[13px] text-text-muted">{t('public.vitrine.example')}</p>
        <SceneButton playing={playing} onClick={() => setPlaying(!playing)} testid="page-play" className="motion-reduce:hidden" />
      </div>
      <DetailedFacts
        prefix={`${K}.fact`}
        testid="page-facts"
        facts={[
          { key: 'control', rows: [text('control', 'fields'), text('control', 'price'), text('control', 'double')] },
          { key: 'figures', rows: [figure('fans'), figure('impressions'), figure('engagements')] },
          { key: 'agent', rows: [text('agent', 'languages'), text('agent', 'tone'), text('agent', 'questions')] },
        ]}
      />
    </VitrineSection>
  );
}
