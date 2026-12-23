'use client';
// New back office — « Modération »: the whole product inside the review panel (Figma BO-04b `1160:45318`; 15 §5.3).
// Owner's test of 23/12/2026: « when I accept a product I have to see full details ». Under the photos and the texts the
// moderator reads: reference, state, prices, unit, weight, stock, who created it and when, how often it was ordered, the
// agents that sell it, the search words, every variant with its price and stock, what the AI saw on each photo, and the
// last decisions taken on the same shop. Read only — the decision stays in the panel below.
import { formatMoney, type ModerationItemDetailDto } from '@djaber/shared';
import { Ltr, MonoChip, Skeleton } from '@djaber/ui';
import type { ReactNode } from 'react';
import { useFormats } from '@/features/admin/ui';
import { decisionLabel } from '@/features/admin-moderation/ui';
import { useT } from '@/lib/i18n';

function Block({ title, children, testId }: { title: string; children: ReactNode; testId?: string }) {
  return (
    <section className="mt-4 rounded-card border border-line-hairline px-3 py-2.5" data-testid={testId}>
      <h3 className="ts-label-micro uppercase text-text-muted">{title}</h3>
      <div className="mt-2 text-[13px]">{children}</div>
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-line-hairline py-1.5 last:border-b-0">
      <dt className="shrink-0 text-text-secondary">{label}</dt>
      <dd className="min-w-0 text-end">{children}</dd>
    </div>
  );
}

const TONE = { approved: 'success', appeal_accepted: 'success', rejected: 'danger', appeal_rejected: 'danger' } as const;

export function ProductSheet({ detail }: { detail: ModerationItemDetailDto | null }) {
  const t = useT();
  const f = useFormats();
  // the row is shown at once; the sheet arrives with the detail
  if (!detail) {
    return (
      <div className="mt-4 flex flex-col gap-2" aria-busy data-testid="bo-product-sheet-loading">
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  const p = detail.productSheet;
  const history = detail.shopHistory ?? [];
  if (detail.type !== 'product') return null;
  return (
    <div data-testid="bo-product-sheet">
      {p ? (
        <>
          <Block title={t('bo.moderation.sheet.title')} testId="bo-product-facts">
            <dl>
              <Fact label={t('bo.moderation.sheet.sku')}>
                <Ltr className="font-mono text-[12px]">{p.sku}</Ltr>
              </Fact>
              <Fact label={t('bo.moderation.sheet.state')}>{p.active ? t('bo.moderation.sheet.state.active') : <span className="text-accent-starred">{t('bo.moderation.sheet.state.inactive')}</span>}</Fact>
              {p.oldPrice !== null ? (
                <Fact label={t('bo.moderation.sheet.oldPrice')}>
                  <Ltr className="text-text-secondary line-through">{formatMoney(p.oldPrice)}</Ltr>
                </Fact>
              ) : null}
              <Fact label={t('bo.moderation.sheet.stock')}>
                {p.stock === null ? (
                  <span className="text-text-secondary">{t('bo.moderation.sheet.stock.untracked')}</span>
                ) : (
                  <span className={p.stock <= 0 ? 'text-accent-alert' : undefined}>
                    {t('bo.moderation.sheet.stock.value', { count: Math.max(0, p.stock) })}
                    {p.sellOutOfStock ? <span className="text-text-secondary"> · {t('bo.moderation.sheet.stock.backorder')}</span> : null}
                  </span>
                )}
              </Fact>
              {p.unit ? <Fact label={t('bo.moderation.sheet.unit')}>{p.unit}</Fact> : null}
              {p.weightGrams ? (
                <Fact label={t('bo.moderation.sheet.weight')}>
                  <Ltr>{t('bo.moderation.sheet.weightValue', { grams: f.num(p.weightGrams) })}</Ltr>
                </Fact>
              ) : null}
              <Fact label={t('bo.moderation.sheet.created')}>{p.createdBy ? t('bo.moderation.sheet.createdBy', { date: f.date(p.createdAt), name: p.createdBy }) : f.date(p.createdAt)}</Fact>
              <Fact label={t('bo.moderation.sheet.updated')}>{f.dateTime(p.updatedAt)}</Fact>
              <Fact label={t('bo.moderation.sheet.orders')}>{t('bo.moderation.sheet.ordersValue', { count: p.orders })}</Fact>
              <Fact label={t('bo.moderation.sheet.agents')}>{t('bo.moderation.sheet.agentsValue', { count: p.agents })}</Fact>
            </dl>
            <div className="mt-2">
              <div className="text-text-secondary">{t('bo.moderation.sheet.keywords')}</div>
              {p.keywords.length ? (
                <div className="mt-1 flex flex-wrap gap-1" dir="auto" data-testid="bo-product-keywords">
                  {p.keywords.map((k) => (
                    <MonoChip key={k}>{k}</MonoChip>
                  ))}
                </div>
              ) : (
                <div className="mt-0.5 text-text-muted">{t('bo.moderation.sheet.keywords.none')}</div>
              )}
            </div>
          </Block>

          {p.variants.length ? (
            <Block title={t('bo.moderation.sheet.variants', { count: p.variants.length })} testId="bo-product-variants">
              <ul className="flex flex-col">
                {p.variants.map((v) => (
                  <li key={v.id} className="flex items-baseline justify-between gap-3 border-b border-line-hairline py-1.5 last:border-b-0">
                    <span className="min-w-0">
                      <span className="block truncate" dir="auto" title={v.name}>
                        {v.name}
                      </span>
                      <span className="block ts-label-micro text-text-muted">
                        {v.sku ? <Ltr className="font-mono">{v.sku}</Ltr> : null}
                        {v.sku ? ' · ' : ''}
                        {p.trackStock ? t('bo.moderation.sheet.stock.value', { count: Math.max(0, v.stock) }) : t('bo.moderation.sheet.stock.untracked')}
                        {v.active ? '' : ` · ${t('bo.moderation.sheet.variant.inactive')}`}
                      </span>
                    </span>
                    <Ltr className="shrink-0 whitespace-nowrap tabular-nums">{formatMoney(v.price)}</Ltr>
                  </li>
                ))}
              </ul>
            </Block>
          ) : null}

          {p.images.length ? (
            <Block title={t('bo.moderation.sheet.photos', { count: p.images.length })} testId="bo-product-photos">
              <ul className="flex flex-col">
                {p.images.map((img, i) => (
                  <li key={img.url} className="border-b border-line-hairline py-1.5 last:border-b-0">
                    <a href={img.url} target="_blank" rel="noreferrer" className="underline-offset-2 hover:underline">
                      {t('adminMod.panel.image', { n: i + 1 })}
                    </a>
                    <span className="text-text-secondary">
                      {img.primary ? ` · ${t('bo.moderation.sheet.photo.primary')}` : ''}
                      {img.width && img.height ? (
                        <>
                          {' · '}
                          <Ltr>{t('bo.moderation.sheet.photo.size', { w: img.width, h: img.height })}</Ltr>
                        </>
                      ) : null}
                    </span>
                    {img.flag ? <MonoChip tone="danger" className="ms-2">{img.flag}</MonoChip> : null}
                    {img.caption ? (
                      <p className="mt-0.5 text-text-secondary" dir="auto">
                        {t('bo.moderation.sheet.photo.caption', { text: img.caption })}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            </Block>
          ) : null}
        </>
      ) : null}

      <Block title={t('bo.moderation.sheet.shopHistory')} testId="bo-product-shop-history">
        {history.length ? (
          <ul className="flex flex-col">
            {history.map((h) => (
              <li key={h.id} className="flex items-baseline justify-between gap-3 border-b border-line-hairline py-1.5 last:border-b-0">
                <span className="min-w-0">
                  <span className="block truncate" dir="auto" title={h.name ?? undefined}>
                    {h.name ?? '—'}
                  </span>
                  <span className="block ts-label-micro text-text-muted">
                    {f.date(h.decidedAt)}
                    {h.decision ? ` · ${decisionLabel(t, h.decision, 'product')}` : ''}
                    {h.byAi ? ` · ${t('bo.moderation.sheet.shopHistory.byAi')}` : ''}
                  </span>
                </span>
                <MonoChip tone={TONE[h.status as keyof typeof TONE] ?? 'warning'}>{t(`adminMod.status.${h.status}`)}</MonoChip>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-text-muted">{t('bo.moderation.sheet.shopHistory.none')}</p>
        )}
      </Block>
    </div>
  );
}
