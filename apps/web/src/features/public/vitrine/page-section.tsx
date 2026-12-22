'use client';
// Vitrine, section 2 — « Votre page devient votre boutique » (15-vitrine §3; features CHN-01, CHN-07, CHN-08, AGT-03).
// The wall of posts of a page is read one post at a time; each post turns into the product card found in it, under the
// same photo. Then the merchant checks and imports. The drawing is hidden from screen readers, which get one sentence.
import { formatNumber } from '@djaber/shared';
import { Ltr, cn } from '@djaber/ui';
import { Check } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { FacebookGlyph, PlatformGlyph } from './glyphs';
import s from './page-section.module.css';
import { Facts, SceneButton, VitrineSection } from './parts';
import { PostPicture } from './post-pictures';
import { IMPORT_STEP, PAGE_FIGURES, POSTS, POST_STEPS, SUMMARY_STEP, postAt, summary, type Network, type Post } from './posts';
import { useScene } from './use-scene';

const K = 'public.vitrine.page';
const FACTS = ['posts', 'control', 'chats', 'figures'] as const;
const NetworkGlyph = ({ network, className }: { network: Network; className: string }) => (network === 'facebook' ? <FacebookGlyph className={className} /> : <PlatformGlyph platform="instagram" className={className} />);
const PIC = 'aspect-[16/10] w-full';
const TEXT = 'flex h-[104px] flex-col justify-between px-3 py-2.5 md:max-lg:h-[112px] lg:h-[88px] lg:px-4 lg:py-3';

function Tile({ post, index, step }: { post: Post; index: number; step: number }) {
  const t = useT();
  const at = postAt(index, step);
  const product = post.result !== 'skipped';
  const skipped = !product && at === 'read';
  const picked = post.result === 'new' && step >= SUMMARY_STEP;
  return (
    <li className="relative overflow-hidden rounded-[12px] border border-line-edge bg-ink-raised">
      <PostPicture id={post.id} className={cn(PIC, 'transition-opacity duration-500', skipped && 'opacity-30')} />
      <div className={TEXT}>
        <p lang={post.lang} dir={post.lang === 'ar' ? 'rtl' : 'ltr'} className={cn('line-clamp-2 text-[13.5px] leading-snug', post.lang === 'ar' && '[font-family:var(--font-arabic)]', skipped && 'text-text-muted')}>
          {t(`${K}.post.${post.id}`)}
        </p>
        <p className="flex items-center gap-1.5 text-[13px] text-text-secondary">
          {skipped ? null : <NetworkGlyph network={post.network} className="size-3.5 shrink-0" />}
          <span className="truncate">{skipped ? t(`${K}.skipped`) : t(`${K}.network.${post.network}`)}</span>
        </p>
      </div>
      {product ? (
        <div className={cn('absolute inset-0 bg-text-primary text-ink-base', s.card, at !== 'waiting' && s.cardOn)}>
          <PostPicture id={post.id} className={PIC} />
          <div className={TEXT}>
            <div className="min-w-0">
              <p className="line-clamp-2 text-[15px] font-semibold leading-snug lg:line-clamp-1">{t(`${K}.product.${post.id}`)}</p>
              <p className="truncate text-[13px] text-ink-base/65">{t(`${K}.category.${post.id}`)}</p>
            </div>
            {post.result === 'new' ? (
              <p className="text-[16px] font-semibold leading-none">
                <Ltr className="tabular-nums">{`${formatNumber(post.price ?? 0)} DA`}</Ltr>
              </p>
            ) : (
              <p className="truncate text-[13px] font-medium underline decoration-ink-base/30 underline-offset-4">{t(`${K}.result.${post.result}`)}</p>
            )}
          </div>
          {step >= SUMMARY_STEP ? (
            <span className={cn('absolute end-2.5 top-2.5 flex size-7 items-center justify-center rounded-full border', s.pop, picked ? 'border-text-primary bg-ink-base text-text-primary' : 'border-ink-base/40 bg-text-primary')}>
              {picked ? <Check className="size-4" strokeWidth={2.6} /> : null}
            </span>
          ) : null}
        </div>
      ) : null}
      {at === 'reading' ? <span className={cn('absolute inset-x-0 h-[3px] -translate-y-1/2 bg-text-primary ring-1 ring-ink-base', s.line)} /> : null}
    </li>
  );
}

export function PageSection() {
  const t = useT();
  const { root, step, state, toggle } = useScene(POST_STEPS);
  const n = summary();
  const read = Math.min(step, POSTS.length);
  const all = step >= SUMMARY_STEP;
  const imported = step >= IMPORT_STEP;
  return (
    <VitrineSection id="page" title={t(`${K}.title`)} text={t(`${K}.text`)}>
      <figure ref={root} className="m-0 overflow-hidden rounded-[20px] border border-line-edge bg-ink-surface" data-testid="page-stage" data-step={step} data-state={state}>
        <figcaption className="sr-only">{t(`${K}.description`)}</figcaption>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-4 border-b border-line-hairline px-4 py-3.5 md:px-5">
          <div aria-hidden className="min-w-0 flex-1 basis-40">
            <p className="truncate text-[15px] font-medium">{t('public.hero.shop.fashion')}</p>
            <p className="flex items-center gap-1.5 text-[13px] text-text-secondary">
              <NetworkGlyph network="facebook" className="size-3.5" />
              <NetworkGlyph network="instagram" className="size-3.5" />
              <span className="ms-0.5 truncate">{t(`${K}.networks`)}</span>
            </p>
          </div>
          <dl aria-hidden className="flex gap-6 max-md:order-3 max-md:w-full max-md:justify-between md:gap-9">
            {PAGE_FIGURES.map((f) => (
              <div key={f.key} className="flex flex-col-reverse">
                <dt className="text-[13px] text-text-secondary">{t(`${K}.figure.${f.key}`)}</dt>
                <dd className="m-0 text-[18px] font-semibold leading-snug tabular-nums">
                  <Ltr>{formatNumber(f.value)}</Ltr>
                </dd>
              </div>
            ))}
          </dl>
          <SceneButton state={state} onClick={toggle} testid="page-play" />
        </div>
        <ul aria-hidden className="grid grid-cols-2 gap-2.5 p-2.5 md:grid-cols-4 md:gap-3.5 md:p-3.5">
          {POSTS.map((p, i) => (
            <Tile key={p.id} post={p} index={i} step={step} />
          ))}
        </ul>
        <div aria-hidden className="relative flex min-h-[88px] flex-wrap items-center max-[560px]:min-h-[134px] max-[560px]:content-start justify-between gap-x-6 gap-y-3 bg-text-primary px-4 py-4 text-ink-base md:px-5">
          <span className="absolute inset-x-0 top-0 h-1 bg-ink-base/10">
            <span className={cn('block h-full bg-ink-base', s.bar)} style={{ width: `${(read / POSTS.length) * 100}%` }} />
          </span>
          <div className="min-w-0">
            <p className="text-[17px] font-semibold leading-snug">{all ? t(`${K}.found`, { count: String(n.detected) }) : t(`${K}.progress`, { done: String(read), total: String(n.posts) })}</p>
            <p className="text-[14px] text-ink-base/65">{t(all ? `${K}.check` : `${K}.reads`)}</p>
          </div>
          {all ? (
            <span key={imported ? 'done' : 'import'} className={cn('flex h-11 items-center gap-2 rounded-card bg-ink-base px-5 text-[15px] font-medium text-text-primary', s.pop)}>
              {imported ? <Check className="size-4" strokeWidth={2.6} /> : null}
              {t(imported ? `${K}.imported` : `${K}.import`, { count: String(n.ready) })}
            </span>
          ) : null}
        </div>
      </figure>
      <Facts prefix={`${K}.fact`} keys={FACTS} testid="page-facts" />
      <p className="text-[13px] text-text-muted">{t('public.vitrine.example')}</p>
    </VitrineSection>
  );
}
