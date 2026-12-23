'use client';
// Shared frame of the new back office screens (`/backoffice/*`, docs/specs/15-back-office-v3.md §3; Figma page « Back
// office V3 — proposition »). One screen = `BoPage` (eyebrow, title, one sentence, header actions, permission gate),
// optional `BoTabs` (the tab lives in the URL: `?tab=`), then ONE list or ONE panel — never two tables on a page.
// Lists reuse the admin list kit (`@/features/admin/list-kit`: filters, chips, sortable headers, pagination — all in the URL).
import type { PlatformPermission } from '@djaber/shared';
import { Card, cn, EmptyState, PageHeader, PillTabs } from '@djaber/ui';
import { ImageOff } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useCallback, useState, type ReactNode } from 'react';
import { AdminForbidden } from '@/features/admin/admin-page';
import { usePlatform } from '@/features/admin/platform';
import { usePathname, useRouter } from '@/i18n/navigation';
import { useDocumentTitle } from '@/lib/document-title';
import { useT } from '@/lib/i18n';

export type BoTab<K extends string = string> = { key: K; label: string; count?: number | null; permission?: PlatformPermission };

/**
 * The tab of a screen, kept in the URL (`?tab=`; the first tab has no parameter). Changing the tab drops every other
 * parameter: the filters, the sort and the open sheet belong to the list of the tab that is left.
 */
export function useBoTab<K extends string>(keys: readonly K[], param = 'tab'): [K, (k: K) => void] {
  const raw = useSearchParams().get(param);
  const router = useRouter();
  const pathname = usePathname();
  const current = (keys as readonly string[]).includes(raw ?? '') ? (raw as K) : keys[0]!;
  const set = useCallback((k: K) => router.replace(k === keys[0] ? pathname : `${pathname}?${param}=${encodeURIComponent(k)}`, { scroll: false }), [router, pathname, keys, param]);
  return [current, set];
}

/** Tab strip of a screen. Tabs whose `permission` the role does not hold are left out. */
export function BoTabs<K extends string>({ tabs, value, onChange, label }: { tabs: BoTab<K>[]; value: K; onChange: (k: K) => void; label?: string }) {
  const t = useT();
  const { can } = usePlatform();
  const visible = tabs.filter((x) => !x.permission || can(x.permission));
  return (
    <PillTabs
      label={label ?? t('bo.kit.tabs')}
      value={value}
      onChange={(k) => onChange(k as K)}
      tabs={visible.map((x) => ({ key: x.key, label: x.label, count: x.count }))}
      // on a desktop every tab is in view (a strip that scrolls sideways hid « Règles » behind the edge); a phone keeps the strip
      className="lg:flex-wrap lg:overflow-x-visible"
    />
  );
}

/**
 * Frame of a back office screen: permission gate (a role without the key reads the 403 state; the API refuses too),
 * document title, header. `eyebrow` = the area in small capitals above the title (« BOUTIQUES », « IA »…).
 */
export function BoPage({
  eyebrow,
  title,
  description,
  actions,
  permission,
  tabs,
  fill,
  testId,
  children,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
  permission: PlatformPermission;
  /** the `BoTabs` strip, drawn right under the header */
  tabs?: ReactNode;
  /** full height on wide screens: one panel inside grows and scrolls on its own (a ticket thread) */
  fill?: boolean;
  testId?: string;
  children: ReactNode;
}) {
  const { can, role } = usePlatform();
  useDocumentTitle(title);
  if (!can(permission)) return <AdminForbidden role={role} />;
  return (
    <div className={fill ? 'flex flex-col gap-5 xl:h-full xl:min-h-[34rem]' : 'flex flex-col gap-5'} data-testid={testId}>
      <PageHeader eyebrow={eyebrow} title={title} description={description} actions={actions} />
      {tabs}
      {children}
    </div>
  );
}

/** Placeholder of a screen that is not written yet (never shipped: every route replaces it before the switch). */
export function BoSoon() {
  const t = useT();
  return (
    <Card className="py-10" data-testid="bo-soon">
      <EmptyState title={t('bo.kit.soon.title')} description={t('bo.kit.soon.description')} />
    </Card>
  );
}

const initialsOf = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

/**
 * The picture of a record in a list or a sheet (Figma BO-02, BO-04, BO-10): the logo of a shop, the photo of a person or a
 * page (round), the first photo of a product (`square`). No picture, or a picture that does not load: the initials — a
 * product shows the « no picture » mark instead, so a product without photo is seen at a glance.
 */
export function BoThumb({ src, name, size = 32, square, product, className }: { src?: string | null; name: string; size?: number; square?: boolean; product?: boolean; className?: string }) {
  const t = useT();
  const [failed, setFailed] = useState<string | null>(null);
  const shown = src && failed !== src ? src : null;
  return (
    <span
      style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.36)) }}
      className={cn('inline-flex shrink-0 items-center justify-center overflow-hidden border border-line-edge bg-ink-raised font-medium text-text-secondary', square || product ? 'rounded-[8px]' : 'rounded-full', className)}
      title={shown ? undefined : product ? t('bo.thumb.none') : undefined}
      data-testid="bo-thumb"
      data-empty={shown ? undefined : true}
    >
      {shown ? (
        // eslint-disable-next-line @next/next/no-img-element -- files of the platform's own storage, already sized by the API
        <img src={shown} alt={name} loading="lazy" className="size-full object-cover" onError={() => setFailed(shown)} />
      ) : product ? (
        <ImageOff className="size-[45%] text-text-muted" aria-label={t('bo.thumb.none')} />
      ) : (
        <span aria-hidden>{initialsOf(name) || '·'}</span>
      )}
    </span>
  );
}

/** First cell of a row: the picture, the name and one line under it (who owns the shop, the category and photos of a product…). */
export function BoIdentity({ name, sub, src, square, product, size = 32, title }: { name: string; sub?: ReactNode; src?: string | null; square?: boolean; product?: boolean; size?: number; title?: string }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5" title={title ?? name}>
      <BoThumb src={src} name={name} size={size} square={square} product={product} />
      <span className="block min-w-0">
        <span className="block truncate text-[14px] font-medium">{name}</span>
        {sub ? <span className="block truncate ts-label-micro uppercase text-text-muted">{sub}</span> : null}
      </span>
    </span>
  );
}
