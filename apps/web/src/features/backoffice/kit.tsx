'use client';
// Shared frame of the new back office screens (`/backoffice/*`, docs/specs/15-back-office-v3.md §3; Figma page « Back
// office V3 — proposition »). One screen = `BoPage` (eyebrow, title, one sentence, header actions, permission gate),
// optional `BoTabs` (the tab lives in the URL: `?tab=`), then ONE list or ONE panel — never two tables on a page.
// Lists reuse the admin list kit (`@/features/admin/list-kit`: filters, chips, sortable headers, pagination — all in the URL).
import type { PlatformPermission } from '@djaber/shared';
import { Card, EmptyState, PageHeader, PillTabs } from '@djaber/ui';
import { useSearchParams } from 'next/navigation';
import { useCallback, type ReactNode } from 'react';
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
