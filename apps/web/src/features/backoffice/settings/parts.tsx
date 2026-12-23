'use client';
// Shared pieces of « Configuration »: the address of the page (section of the rail + sub-tab), the rail itself, the
// bridge that lets a list the API returns whole use the same list kit as the paged ones (state in the URL), and a person
// of Djaber's team in a cell (photo, then name).
import type { UseQueryResult } from '@tanstack/react-query';
import { cn } from '@djaber/ui';
import { useSearchParams } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import type { AdminList } from '@/features/admin/api';
import { usePlatform } from '@/features/admin/platform';
import { shortName } from '@/features/admin/ui';
import { BoThumb } from '@/features/backoffice/kit';
import { Link, usePathname, useRouter } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import type { ListController } from '@/lib/use-list-state';
import { localList, sectionOf, settingsHref, tabOf, visibleSections, type LocalListConfig } from './logic';
import type { BoSettingsSection } from './specs';

/**
 * Where the page is: the section of the rail (`?section=`, none for the first one the role may read) and the sub-tab of
 * that section (`?tab=`, none for the first). `go` changes either and drops every other parameter — the filters, the
 * sort, the page and the open sheet belong to the list that is left.
 */
export function useSettingsNav() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { can } = usePlatform();
  const sections = useMemo(() => visibleSections(can), [can]);
  const section = sectionOf(params.get('section'), sections);
  const tab = section ? tabOf(section, params.get('tab')) : null;
  const first = sections[0] ?? null;
  const href = useCallback((s: BoSettingsSection, t?: string | null, extra?: Record<string, string>) => settingsHref(pathname, s, t, first, extra), [pathname, first]);
  const go = useCallback((s: BoSettingsSection, t?: string | null, extra?: Record<string, string>) => router.replace(href(s, t, extra), { scroll: false }), [router, href]);
  return { sections, section, tab, href, go };
}
export type SettingsNav = ReturnType<typeof useSettingsNav>;

/** The rail of sections: a column beside the page on wide screens, a strip that scrolls sideways above it on small ones. */
export function SettingsRail({ nav }: { nav: SettingsNav }) {
  const t = useT();
  return (
    <nav aria-label={t('bo.settings.rail.label')} className="min-w-0 xl:sticky xl:top-4" data-testid="bo-settings-rail">
      <div className="mb-2 hidden ts-label-micro uppercase text-text-muted xl:block">{t('nav.bo.settings')}</div>
      <ul className="flex gap-1 overflow-x-auto xl:flex-col xl:overflow-visible">
        {nav.sections.map((s) => {
          const active = s === nav.section;
          return (
            <li key={s} className="shrink-0">
              <Link
                href={nav.href(s)}
                scroll={false}
                aria-current={active ? 'page' : undefined}
                data-testid={`bo-settings-rail-${s}`}
                className={cn('flex h-10 items-center whitespace-nowrap rounded-card px-3 text-[14px] text-text-secondary hover:bg-ink-raised hover:text-text-primary', active && 'bg-ink-raised font-medium text-text-primary')}
              >
                {t(`bo.settings.section.${s}`)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** « CONFIGURATION › OFFRES » above the title of a section. */
export function useSectionEyebrow(section: BoSettingsSection) {
  const t = useT();
  return t('bo.settings.eyebrow', { section: t(`bo.settings.section.${section}`) });
}

/**
 * A list the API returns whole (offers, packs, price lists, team, queues), shown with the list kit: the search, the
 * filters, the sort and the page of `list` (all in the URL) are applied here. `rows` must keep its identity between
 * renders (the query data, or a memo).
 */
export function useLocalList<Row>(query: UseQueryResult<unknown>, rows: readonly Row[] | undefined, list: ListController, cfg: LocalListConfig<Row>): UseQueryResult<AdminList<Row>> {
  const s = list.state;
  const data = useMemo(() => (rows ? { ...localList(rows, s, cfg), meta: {} } : undefined), [rows, s, cfg]);
  return { ...query, data } as unknown as UseQueryResult<AdminList<Row>>;
}

/** A person of Djaber's team in a cell: the photo (or the initials) before the short name; « — » when nobody is known. */
export function PersonCell({ person }: { person: { firstName: string; lastName: string; avatarUrl?: string | null } | null | undefined }) {
  const name = shortName(person);
  if (!person || !name) return <span className="text-text-muted">—</span>;
  return (
    <span className="flex min-w-0 items-center gap-2" title={name}>
      <BoThumb src={person.avatarUrl} name={name} size={24} />
      <span className="truncate">{name}</span>
    </span>
  );
}
