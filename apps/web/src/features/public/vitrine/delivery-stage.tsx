'use client';
// The scene of the delivery section (15-vitrine §4): one parcel, from the confirmation call to the customer's door. Its
// photo at each stage, the map of the 69 wilayas with the road it takes, and the tracking page its customer sees. On a
// phone the photo and the map share one frame. The drawing is hidden from screen readers, which get one sentence.
import { Ltr, cn } from '@djaber/ui';
import { Check, PhoneCall } from 'lucide-react';
import type { ReactNode } from 'react';
import { useT } from '@/lib/i18n';
import { ALGER, AT_GHARDAIA, AT_IN_SALAH, GHARDAIA, IN_SALAH, LAND, ROUTE, TAMANRASSET, WILAYAS, project } from './algeria';
import s from './delivery-section.module.css';
import e from './page-section.module.css';
import { DURATIONS, FEES, LAST, ORDER, PHOTOS, STEPS, TRACKING, WILAYA_TOTAL, at, orderAt, type Photo } from './parcel';
import { Dzd, Row, SceneButton, wait } from './parts';
import blank from './photos/parcel-blank.webp';
import door from './photos/parcel-door.webp';
import label from './photos/parcel-label.webp';
import pack from './photos/parcel-pack.webp';
import van from './photos/parcel-van.webp';
import { useScene } from './use-scene';

const K = 'public.vitrine.delivery';
const SRC: Record<Photo, { src: string }> = { pack, blank, label, van, door };
const PRICES = at('prices');
const PRICE = at('price');
const LEAVES = at('pickedUp');
/** Steps where a phone shows the map in the frame, instead of the photo. */
const mapOnPhone = (step: number) => step === PRICES || step === PRICE || (step >= LEAVES && step < LAST);

function PhotoFrame({ step }: { step: number }) {
  const t = useT();
  const now = STEPS[step]!.photo;
  const under = PHOTOS[(PHOTOS.indexOf(now) + PHOTOS.length - 1) % PHOTOS.length]!;
  // the carton closes and gets its label from top to bottom; it travels in the reading direction
  const down = now === 'blank' || now === 'label';
  const call = step === at('call');
  const pill = call ? 'call' : step === at('confirmed') ? 'confirmed' : step === LAST ? 'delivered' : null;
  return (
    <div className={cn(s.view, 'relative overflow-hidden rounded-[14px] bg-ink-raised')} data-photo={now}>
      {PHOTOS.map((p) => (
        <img
          key={p}
          src={SRC[p].src}
          alt=""
          width={640}
          height={800}
          loading="lazy"
          decoding="async"
          draggable={false}
          className={cn(s.photo, p === now ? cn('z-[2]', down ? s.down : s.along) : p === under ? 'z-[1]' : 'invisible')}
        />
      ))}
      <span key={now} className={cn(s.edge, 'z-[3]', down ? s.edgeDown : s.edgeAlong)} />
      {pill ? (
        <span className="absolute inset-x-0 bottom-4 z-[4] flex justify-center">
          <span key={pill} className={cn('flex h-10 items-center gap-2 rounded-full bg-text-primary px-4 text-[15px] font-medium text-ink-base', e.pop)} style={wait(pill === 'delivered' ? 0.7 : 0.1)}>
            {call ? <PhoneCall className={cn('size-4', s.ring)} /> : <Check className="size-4" strokeWidth={2.8} />}
            {t(`${K}.pill.${pill}`)}
          </span>
        </span>
      ) : null}
    </div>
  );
}

const alger = project(WILAYAS[ALGER - 1]!);
const goal = project(WILAYAS[TAMANRASSET - 1]!);
const towns = WILAYAS.map((w) => {
  const p = project(w);
  return { ...p, delay: Math.hypot(p.x - alger.x, p.y - alger.y) / 75 };
});
/** Side of its town where a label is written, so that none leaves the frame. */
const SIDE: Record<string, string> = {
  alger: '-translate-x-1/2 -translate-y-[calc(100%+9px)]',
  oran: '-translate-x-[calc(100%+10px)] -translate-y-1/2',
  constantine: '-translate-x-[42%] translate-y-[11px]',
  bechar: '-translate-x-1/2 translate-y-[11px]',
  tamanrasset: '-translate-x-1/2 translate-y-[13px]',
  town: 'translate-x-[12px] -translate-y-1/2',
};

function Tag({ id, wilaya, side = id, className, delay = 0, children }: { id: string; wilaya: number; side?: string; className: string; delay?: number; children?: ReactNode }) {
  const t = useT();
  const p = project(WILAYAS[wilaya - 1]!);
  return (
    <span className={cn('absolute', SIDE[side])} style={{ insetInlineStart: `${p.x}%`, top: `${p.y}%` }}>
      <bdi className={cn('flex items-baseline gap-1.5 whitespace-nowrap text-[13px] font-medium leading-none', className, e.pop)} style={wait(delay)}>
        {t(`${K}.city.${id}`)}
        {children}
      </bdi>
    </span>
  );
}

function Algeria({ step }: { step: number }) {
  const t = useT();
  const { road } = STEPS[step]!;
  // a dash that starts at the very end of a path is not drawn
  const head = -Math.min(road, 0.999);
  const chosen = step >= PRICE;
  const moving = step >= LEAVES;
  const pill = 'rounded-full px-2.5 py-[7px]';
  return (
    <div className={cn(s.map, 'flex flex-col justify-between gap-4 transition-opacity duration-500 max-md:z-[5] max-md:items-center max-md:justify-center max-md:rounded-[14px] max-md:bg-ink-surface', !mapOnPhone(step) && 'max-md:opacity-0')}>
      <div dir="ltr" className="relative mt-3 aspect-square w-full max-w-[318px] md:mx-auto md:max-w-[492px]">
        <svg viewBox="0 0 100 100" className={cn('absolute inset-0 size-full overflow-visible', step === PRICES && s.lit, !moving && s.back)}>
          <path d={LAND} stroke="var(--line-lit)" strokeWidth="1.15" strokeLinecap="round" fill="none" />
          {towns.map((p, i) => (
            <circle key={i} cx={p.x.toFixed(2)} cy={p.y.toFixed(2)} r="0.55" fill="var(--text-primary)" className={s.town} style={wait(p.delay)} />
          ))}
          {chosen ? (
            <>
              <path d={ROUTE} stroke="var(--text-muted)" strokeWidth="0.45" strokeDasharray="0.1 1.5" strokeLinecap="round" fill="none" />
              <circle cx={alger.x} cy={alger.y} r="1.1" fill="var(--text-primary)" />
              {step < LAST ? <circle cx={goal.x} cy={goal.y} r="1.1" fill="none" stroke="var(--text-primary)" strokeWidth="0.25" className={s.goal} /> : null}
              <circle cx={goal.x} cy={goal.y} r="1.5" fill="var(--ink-base)" stroke="var(--text-primary)" strokeWidth="0.7" />
            </>
          ) : null}
          <path d={ROUTE} pathLength={1} className={s.road} stroke="var(--text-primary)" strokeWidth="0.8" strokeDashoffset={1 - road} opacity={moving ? 1 : 0} />
          <path d={ROUTE} pathLength={1} className={s.parcel} stroke="var(--ink-base)" strokeWidth="5.4" strokeDashoffset={head} opacity={moving ? 1 : 0} />
          <path d={ROUTE} pathLength={1} className={s.parcel} stroke="var(--text-primary)" strokeWidth="3.6" strokeDashoffset={head} opacity={moving ? 1 : 0} />
        </svg>
        {step === PRICES
          ? FEES.map((f) => (
              <Tag key={f.id} id={f.id} wilaya={f.wilaya} delay={towns[f.wilaya - 1]!.delay + 0.25} className={cn(pill, 'border border-line-lit bg-ink-raised')}>
                <Dzd value={f.home} />
              </Tag>
            ))
          : null}
        {chosen ? (
          <>
            <Tag id="alger" wilaya={ALGER} className={cn(pill, 'border border-line-lit bg-ink-raised')} />
            <Tag id="tamanrasset" wilaya={TAMANRASSET} className={cn(pill, 'bg-text-primary text-ink-base')}>
              <Dzd value={ORDER.delivery} />
            </Tag>
          </>
        ) : null}
        {road >= AT_GHARDAIA ? <Tag id="ghardaia" side="town" wilaya={GHARDAIA} delay={1} className="rounded-full bg-ink-base px-2 py-1 max-md:bg-ink-surface" /> : null}
        {road >= AT_IN_SALAH ? <Tag id="inSalah" side="town" wilaya={IN_SALAH} delay={1} className="rounded-full bg-ink-base px-2 py-1 max-md:bg-ink-surface" /> : null}
      </div>
      <p className="flex items-baseline gap-3 max-md:hidden">
        <span className="font-display text-[44px] font-bold leading-none tracking-[-0.04em]">{WILAYA_TOTAL}</span>
        <span className="text-[15px] text-text-secondary">{t(`${K}.map`)}</span>
      </p>
    </div>
  );
}

function Order({ step }: { step: number }) {
  const t = useT();
  const o = orderAt(step);
  const none = <span className="text-text-muted">—</span>;
  const written = (key: string, seconds: number, content: ReactNode) => (
    <span key={key} className={cn('inline-block', e.write)} style={wait(seconds)}>
      {content}
    </span>
  );
  return (
    <dl className={cn(s.rows, 'm-0 border-b border-line-edge')}>
      <Row label={t(`${K}.row.confirmation`)}>{o.confirmed ? written('phone', 0.3, t(`${K}.row.byPhone`)) : none}</Row>
      <Row label={t('public.vitrine.page.product.bag')}>
        <Dzd value={ORDER.item} />
      </Row>
      <Row label={t(`${K}.row.home`)}>{o.delivery ? written('fee', 0.3, <Dzd value={o.delivery} />) : none}</Row>
      <Row label={t(`${K}.row.${o.collected ? 'collected' : 'toCollect'}`)}>
        {o.total ? written(o.collected ? 'collected' : 'total', o.collected ? 0.9 : 0.6, <span className={cn(o.collected && 'rounded-[3px] bg-text-primary px-1.5 py-0.5 text-ink-base')}>{<Dzd value={o.total} />}</span>) : none}
      </Row>
    </dl>
  );
}

function Tracking({ step }: { step: number }) {
  const t = useT();
  const { tracked } = STEPS[step]!;
  const current = TRACKING[tracked - 1];
  return (
    <div className={cn(s.card, 'flex flex-col gap-5 rounded-[24px] bg-text-primary p-5 text-ink-base md:max-xl:gap-6 md:max-xl:p-6 xl:justify-between')}>
      <div className="flex flex-col gap-3 md:max-xl:flex-row md:max-xl:items-end md:max-xl:justify-between md:max-xl:gap-8">
        <div className="flex flex-col gap-1">
          <p className="text-[14px] text-ink-base/65">{t(`${K}.card`)}</p>
          <p className="text-[20px] font-semibold tracking-[-0.01em] rtl:tracking-normal">
            {t(`${K}.card.order`)} <Ltr className="!inline">#{ORDER.number}</Ltr>
          </p>
        </div>
        <p key={current ?? 'none'} className={cn('min-h-[42px] text-[15px] leading-snug md:max-xl:min-h-0 md:max-xl:text-end', e.write)} style={wait(0.3)}>
          {t(`${K}.card.summary.${current ?? 'none'}`)}
        </p>
      </div>
      <ol className="m-0 grid gap-0 p-0 md:max-xl:grid-cols-5 xl:flex-1 xl:grid-rows-[repeat(4,minmax(0,1fr))_auto]">
        {TRACKING.map((id, i) => {
          const done = i < tracked;
          const end = i === TRACKING.length - 1;
          return (
            <li key={id} className="relative flex gap-3.5 max-md:min-h-[46px] max-md:last:min-h-0 md:max-xl:flex-col" data-done={done}>
              {end ? null : (
                <span className="absolute start-[10px] top-[22px] h-[calc(100%-22px)] w-[2px] overflow-hidden bg-ink-base/10 md:max-xl:start-[22px] md:max-xl:top-[10px] md:max-xl:h-[2px] md:max-xl:w-[calc(100%-22px)]">
                  <span className={cn('block size-full origin-top bg-ink-base transition-transform duration-700 md:max-xl:origin-left md:max-xl:rtl:origin-right', i < tracked - 1 ? 'scale-100' : 'scale-y-0 md:max-xl:scale-x-0 md:max-xl:scale-y-100')} />
                </span>
              )}
              <span className={cn('relative flex size-[22px] shrink-0 items-center justify-center rounded-full border-2 transition-colors duration-300', done ? 'border-ink-base bg-ink-base text-text-primary' : 'border-ink-base/20 bg-text-primary')}>
                {done ? <Check className={cn('size-3', e.pop)} strokeWidth={3.4} style={wait(0.2)} /> : null}
              </span>
              <span className="flex min-w-0 flex-col max-md:flex-1 max-md:flex-row max-md:justify-between max-md:gap-3 xl:min-h-[44px]">
                <span className={cn('text-[15px] font-semibold leading-[22px] transition-colors duration-300', !done && 'font-normal text-ink-base/60')}>{t(`${K}.track.${id}`)}</span>
                {done ? (
                  <span className={cn('text-[13px] leading-[20px] text-ink-base/65', e.write)} style={wait(0.35)}>
                    {t(`${K}.track.${id}.at`)}
                  </span>
                ) : null}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function DeliveryStage() {
  const t = useT();
  const { root, step, playing, toggle } = useScene<HTMLElement>(DURATIONS);
  return (
    <div>
      <figure ref={root} className="m-0" data-testid="delivery-stage" data-step={step} data-playing={playing}>
        <figcaption className="sr-only">{t(`${K}.description`)}</figcaption>
        <div aria-hidden className={s.stage}>
          <PhotoFrame step={step} />
          <p className={cn(s.say, 'min-h-[28px] text-[20px] font-semibold leading-[28px] tracking-[-0.01em] rtl:tracking-normal')}>
            <span key={step} className={cn('block', e.write)}>
              {t(`${K}.say.${STEPS[step]!.say}`)}
            </span>
          </p>
          <Algeria step={step} />
          <Order step={step} />
          <Tracking step={step} />
        </div>
      </figure>
      <div className="flex min-h-10 items-center justify-between gap-4 pb-10 pt-5 md:pb-14">
        <p className="text-[13px] text-text-muted">{t('public.vitrine.example')}</p>
        <SceneButton playing={playing} onClick={toggle} testid="delivery-play" className="motion-reduce:hidden" />
      </div>
    </div>
  );
}
