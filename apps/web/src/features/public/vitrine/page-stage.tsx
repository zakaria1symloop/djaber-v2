'use client';
// The scene of section 2 (15-vitrine §3): the Instagram page of a shop in a phone, the AI that reads one post after the
// other, the catalogue that fills up. The photo of the post being read is one element that travels: `boxes` holds the
// places it goes to, measured in the page. The drawing is hidden from screen readers, which get one sentence.
import { formatNumber } from '@djaber/shared';
import { Ltr, cn } from '@djaber/ui';
import { Check, ChevronDown, Clapperboard, Grid3x3, SquareUser } from 'lucide-react';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { useT } from '@/lib/i18n';
import { DjaberNodes, FacebookGlyph, PlatformGlyph } from './glyphs';
import s from './page-section.module.css';
import { SceneButton } from './parts';
import bag from './photos/bag.webp';
import bracelet from './photos/bracelet.webp';
import cream from './photos/cream.webp';
import glasses from './photos/glasses.webp';
import lipstick from './photos/lipstick.webp';
import perfume from './photos/perfume.webp';
import wallet from './photos/wallet.webp';
import watch from './photos/watch.webp';
import { IMPORT_STEP, PAGE_FIGURES, POSTS, PRODUCTS, READY, SCENE_STEPS, TOTAL_STEP, captionParts, foundAt, postAt, type Post, type ProductId } from './posts';
import { useScene } from './use-scene';

const K = 'public.vitrine.page';
const PHOTOS: Record<ProductId, { src: string }> = { bag, bracelet, cream, glasses, lipstick, perfume, wallet, watch };
/** Size of the travelling photo at scale 1 (page-section.module.css `.flyer`). */
const FLYER = { w: 304, h: 380 };
type Box = { x: number; y: number; w: number; h: number };
type Boxes = { tiles: Box[]; slots: Box[]; reader: Box; rtl: boolean };
const wait = (seconds: number) => ({ '--wait': `${seconds}s` }) as CSSProperties;
const Dzd = ({ value }: { value: number }) => <Ltr className="whitespace-nowrap tabular-nums">{`${formatNumber(value)} DA`}</Ltr>;

/** The photo of a post; the « sale » post is a poster with words only, as shops also publish. */
function Picture({ post, big }: { post: Post; big?: boolean }) {
  const t = useT();
  if (post.id !== 'sale') return <img src={PHOTOS[post.id as ProductId].src} alt="" width={640} height={800} loading="lazy" decoding="async" draggable={false} className="size-full object-cover" />;
  return (
    <span className={cn('flex size-full flex-col items-center justify-center bg-text-primary text-center text-ink-base', big ? 'gap-2' : 'gap-0.5')}>
      <Ltr className={cn('font-display font-bold leading-none tracking-[-0.04em]', big ? 'text-[84px]' : 'text-[24px]')}>−20%</Ltr>
      <span className={cn('font-medium leading-tight', big ? 'text-[24px]' : 'text-[7px]')}>{t(`${K}.sale`)}</span>
    </span>
  );
}

function Phone({ step }: { step: number }) {
  const t = useT();
  const stats = [
    { key: 'posts', value: 128 },
    { key: 'fans', value: PAGE_FIGURES.fans },
    { key: 'following', value: 36 },
  ];
  return (
    <div className="mx-auto w-[282px] rounded-[34px] border border-line-lit bg-ink-raised p-2 md:h-[640px] md:w-[288px] md:rounded-[48px] md:p-[9px]">
      <div className="flex h-full flex-col overflow-hidden rounded-[27px] border border-line-hairline bg-ink-base md:rounded-[38px]">
        <div className="hidden h-9 shrink-0 items-center justify-between px-6 text-[13px] font-semibold md:flex">
          <Ltr>9:41</Ltr>
          <span className="h-[21px] w-[72px] rounded-full bg-ink-raised-high" />
          <span className="flex h-[11px] w-[22px] items-center rounded-[3.5px] border border-text-secondary p-[1.5px]">
            <span className="h-full w-3/4 rounded-[1.5px] bg-text-primary" />
          </span>
        </div>
        <div className="flex h-11 shrink-0 items-center justify-between px-3.5">
          <span className="flex items-center gap-1 text-[17px] font-bold tracking-[-0.01em]">
            <Ltr>dar.zina</Ltr>
            <ChevronDown className="size-4" strokeWidth={2.6} />
          </span>
          <span className="flex items-center gap-2.5">
            <FacebookGlyph className="size-[19px] text-text-secondary" />
            <PlatformGlyph platform="instagram" className="size-[19px]" />
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-4 px-3.5 pb-2.5 pt-1">
          <span className="rounded-full border-2 border-text-primary p-[3px]">
            <span className="flex size-[58px] items-center justify-center rounded-full bg-text-primary font-[Georgia,serif] text-[30px] font-semibold leading-none text-ink-base">Z</span>
          </span>
          <dl className="m-0 flex flex-1 justify-between gap-1 text-center">
            {stats.map((x) => (
              <div key={x.key} className="flex flex-col-reverse">
                <dt className="text-[12px] leading-tight text-text-secondary">{t(`${K}.profile.${x.key}`)}</dt>
                <dd className="m-0 text-[15px] font-bold leading-snug tabular-nums">
                  <Ltr>{formatNumber(x.value)}</Ltr>
                </dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="hidden shrink-0 px-3.5 text-[13px] leading-[1.35] md:block">
          <p className="font-semibold">{t(`${K}.profile.name`)}</p>
          <p className="truncate text-text-secondary">{t(`${K}.profile.bio`)}</p>
        </div>
        <div className="hidden shrink-0 grid-cols-2 gap-1.5 px-3.5 pt-2.5 text-center text-[13px] font-semibold md:grid">
          <span className="rounded-[8px] bg-text-primary py-1.5 text-ink-base">{t(`${K}.profile.follow`)}</span>
          <span className="rounded-[8px] bg-ink-raised-high py-1.5">{t(`${K}.profile.message`)}</span>
        </div>
        <div className="mt-1 hidden shrink-0 grid-cols-3 text-text-muted md:grid">
          {[Grid3x3, Clapperboard, SquareUser].map((Icon, i) => (
            <span key={i} className={cn('flex h-9 items-center justify-center', i === 0 && 'border-b border-text-primary text-text-primary')}>
              <Icon className="size-[18px]" />
            </span>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-[2px]">
          {POSTS.map((p, i) => {
            const at = postAt(i, step);
            return (
              <span key={p.id} data-tile className="relative block aspect-[4/5] overflow-hidden">
                <span className={cn('block size-full transition-opacity duration-500', at === 'read' ? 'opacity-10' : at === 'done' ? 'opacity-35' : 'opacity-100')}>
                  <Picture post={p} />
                </span>
                {at === 'done' && p.product ? (
                  <span className={cn('absolute bottom-1.5 end-1.5 flex size-[18px] items-center justify-center rounded-full bg-text-primary text-ink-base', s.pop)}>
                    <Check className="size-3" strokeWidth={3.2} />
                  </span>
                ) : null}
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function Caption({ post, className }: { post: Post | undefined; className?: string }) {
  const t = useT();
  return (
    <p
      key={post?.id ?? 'none'}
      lang={post?.lang}
      dir={post ? (post.lang === 'ar' ? 'rtl' : 'ltr') : undefined}
      className={cn('text-[16px] leading-[1.55] text-text-secondary', post?.lang === 'ar' && '[font-family:var(--font-arabic)]', className)}
    >
      {post
        ? captionParts(t(`${K}.post.${post.id}`)).map((p, i) => (
            <span key={i} className={cn(p.found && s.mark)}>
              {p.text}
            </span>
          ))
        : null}
    </p>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex h-11 items-center justify-between gap-4 border-t border-line-edge text-[15px]">
      <dt className="shrink-0 text-text-secondary">{label}</dt>
      <dd className="m-0 truncate text-end font-medium">{children}</dd>
    </div>
  );
}

function Reader({ step }: { step: number }) {
  const t = useT();
  const post = POSTS[step - 1];
  const total = step >= TOTAL_STEP;
  const value = (key: string, seconds: number, content: ReactNode) => (
    <span key={`${step}-${key}`} className={cn('inline-block', s.write)} style={wait(seconds)}>
      {content}
    </span>
  );
  const missing = <span className="text-text-muted">—</span>;
  return (
    <div className="hidden min-w-0 flex-col justify-between gap-4 md:flex md:max-lg:mx-auto md:w-[304px] lg:max-xl:w-auto lg:max-xl:flex-row lg:max-xl:items-center lg:max-xl:gap-10">
      <div className="flex flex-col gap-5">
        <p className="text-[15px] font-medium">{total ? t(`${K}.read.done`) : post ? t(`${K}.read.now`, { n: String(step), total: String(POSTS.length) }) : t(`${K}.read.ready`)}</p>
        <div data-reader className="relative flex h-[380px] w-[304px] flex-col items-center justify-center">
          {total ? (
            <span key="total" className={cn('flex flex-col items-center gap-2', s.pop)} style={wait(0.35)}>
              <span className="font-display text-[148px] font-bold leading-none tracking-[-0.05em] tabular-nums">{PRODUCTS.length}</span>
              <span className="text-[20px] font-medium">{t(`${K}.read.found`)}</span>
            </span>
          ) : post ? null : (
            <DjaberNodes className="size-20 text-line-lit" />
          )}
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-4 xl:flex-none">
        <Caption post={post} className="h-[50px]" />
        <dl className="m-0 border-b border-line-edge">
          {total ? (
            <>
              <Row label={t(`${K}.sum.read`)}>{value('a', 0.5, POSTS.length)}</Row>
              <Row label={t(`${K}.sum.noPrice`)}>{value('b', 0.6, PRODUCTS.length - READY)}</Row>
              <Row label={t(`${K}.sum.skipped`)}>{value('c', 0.7, POSTS.length - PRODUCTS.length)}</Row>
            </>
          ) : (
            <>
              <Row label={t(`${K}.field.name`)}>{post ? value('name', 1.05, post.product ? t(`${K}.product.${post.id}`) : t(`${K}.skipped`)) : missing}</Row>
              <Row label={t(`${K}.field.category`)}>{post ? value('category', 1.15, post.product ? t(`${K}.category.${post.id}`) : missing) : missing}</Row>
              <Row label={t(`${K}.field.price`)}>{post ? value('price', 1.25, post.price ? <Dzd value={post.price} /> : post.product ? t(`${K}.noPrice`) : missing) : missing}</Row>
            </>
          )}
        </dl>
      </div>
    </div>
  );
}

function Catalogue({ step }: { step: number }) {
  const t = useT();
  const found = foundAt(step);
  const total = step >= TOTAL_STEP;
  const imported = step >= IMPORT_STEP;
  return (
    <div className="flex flex-col justify-between gap-4 rounded-[24px] bg-text-primary p-3 text-ink-base md:p-5 md:max-xl:col-span-2 xl:h-[640px]">
      <div className="flex items-baseline justify-between gap-4 pt-1">
        <p className="truncate text-[17px] font-semibold md:text-[20px]">{t(`${K}.shop`)}</p>
        <p className="shrink-0 text-[14px] text-ink-base/65 md:text-[15px]">{t(`${K}.count`, { countN: found, count: String(found) })}</p>
      </div>
      <ul className="m-0 grid grid-cols-4 gap-x-2 gap-y-3 p-0 md:grid-cols-8 lg:gap-x-3.5 xl:grid-cols-4 xl:gap-y-5">
        {PRODUCTS.map((p) => {
          const landed = postAt(POSTS.indexOf(p), step) === 'done';
          return (
            <li key={p.id} className="min-w-0">
              <span data-slot className="block aspect-[4/5] rounded-[6px] bg-ink-base/[0.06]" />
              <div className="h-[24px] pt-1.5 lg:h-[66px] lg:pt-2">
                {landed ? (
                  <div className={s.write} style={wait(0.45)}>
                    <p className="line-clamp-2 text-[14px] leading-tight max-lg:hidden">{t(`${K}.product.${p.id}`)}</p>
                    <p className="whitespace-nowrap text-[13px] font-semibold leading-tight lg:mt-1 lg:text-[16px]">
                      {p.price ? <Dzd value={p.price} /> : <span className="font-normal text-ink-base/65 underline decoration-ink-base/40 underline-offset-[3px] lg:text-[14px]">
                          <span className="lg:hidden">{t(`${K}.priceShort`)}</span>
                          <span className="max-lg:hidden">{t(`${K}.priceToAdd`)}</span>
                        </span>}
                    </p>
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      <div className="flex items-center justify-between gap-4 border-t border-ink-base/10 pt-3 md:pt-4">
        <p className="text-[14px] leading-snug text-ink-base/65 max-md:hidden">{t(`${K}.approve`)}</p>
        <span className={cn('flex h-11 items-center justify-center gap-2 rounded-card px-5 text-[15px] font-medium transition-colors duration-300 max-md:w-full', total ? 'bg-ink-base text-text-primary' : 'bg-ink-base/[0.06] text-ink-base/65')}>
          {imported ? <Check className={cn('size-4', s.pop)} strokeWidth={2.8} /> : null}
          {t(`${K}.${imported ? 'imported' : 'import'}`, { count: String(READY) })}
        </span>
      </div>
    </div>
  );
}

/** Places of the tiles, the reader and the slots inside the stage, from its start side; measured again when it changes size. */
function useBoxes(root: React.RefObject<HTMLElement | null>) {
  const [boxes, setBoxes] = useState<Boxes | null>(null);
  useEffect(() => {
    const stage = root.current;
    if (!stage) return;
    const measure = () => {
      const o = stage.getBoundingClientRect();
      const rtl = getComputedStyle(stage).direction === 'rtl';
      const box = (el: Element): Box => {
        const r = el.getBoundingClientRect();
        return { x: rtl ? r.right - o.right : r.left - o.left, y: r.top - o.top, w: r.width, h: r.height };
      };
      const all = (q: string) => [...stage.querySelectorAll(q)].map(box);
      const tiles = all('[data-tile]');
      let reader = box(stage.querySelector('[data-reader]')!);
      const middle = tiles[4]!;
      // on a phone there is no reading area: the photo grows over the grid
      if (!reader.w) reader = { w: middle.w * 1.9, h: middle.h * 1.9, x: middle.x + (rtl ? 1 : -1) * middle.w * 0.45, y: middle.y - middle.h * 0.45 };
      setBoxes({ tiles, slots: all('[data-slot]'), reader, rtl });
    };
    const ro = new ResizeObserver(measure);
    ro.observe(stage);
    return () => ro.disconnect();
  }, [root]);
  return boxes;
}
const place = (b: Box): CSSProperties => ({ translate: `${b.x}px ${b.y}px`, scale: `${b.w / FLYER.w} ${b.h / FLYER.h}` });

export function PageStage() {
  const t = useT();
  const { root, step, playing, toggle } = useScene<HTMLElement>(SCENE_STEPS);
  const boxes = useBoxes(root);
  const reading = POSTS[step - 1];
  return (
    <div>
      <figure ref={root} className="relative m-0 grid gap-x-12 gap-y-4 md:grid-cols-[288px_minmax(0,1fr)] md:gap-y-10 xl:grid-cols-[288px_304px_minmax(0,1fr)]" data-testid="page-stage" data-step={step} data-playing={playing}>
        <figcaption className="sr-only">{t(`${K}.description`)}</figcaption>
        <div aria-hidden className="contents">
          <Phone step={step} />
          <Reader step={step} />
          <Caption post={reading} className="min-h-[25px] truncate text-center md:hidden" />
          <Catalogue step={step} />
          {boxes
            ? POSTS.map((p, i) => {
                const at = postAt(i, step);
                const target = at === 'read' ? boxes.reader : at === 'done' && p.product ? boxes.slots[PRODUCTS.indexOf(p)]! : boxes.tiles[i]!;
                return (
                  <span key={p.id} className={cn(s.flyer, at === 'grid' ? s.grid : at === 'read' ? s.read : p.product ? s.done : s.back)} style={place(target)} data-flyer={p.id} data-at={at}>
                    <Picture post={p} big />
                  </span>
                );
              })
            : null}
          {boxes ? (
            <span className={cn('pointer-events-none absolute start-0 top-0 z-20 max-md:hidden', step >= TOTAL_STEP && 'opacity-40', 'transition-opacity duration-500')} style={{ translate: `${boxes.reader.x}px ${boxes.reader.y}px`, width: boxes.reader.w, height: boxes.reader.h }}>
              {['-start-3 -top-3 border-s-2 border-t-2', '-end-3 -top-3 border-e-2 border-t-2', '-bottom-3 -start-3 border-b-2 border-s-2', '-bottom-3 -end-3 border-b-2 border-e-2'].map((c) => (
                <span key={c} className={cn('absolute size-7 border-text-primary', c)} />
              ))}
              {reading ? <span key={reading.id} className={s.scan} /> : null}
            </span>
          ) : null}
        </div>
      </figure>
      <div className="flex min-h-10 items-center justify-between gap-4 pb-10 pt-5 md:pb-14">
        <p className="text-[13px] text-text-muted">{t('public.vitrine.example')}</p>
        <SceneButton playing={playing} onClick={toggle} testid="page-play" className="motion-reduce:hidden" />
      </div>
    </div>
  );
}
