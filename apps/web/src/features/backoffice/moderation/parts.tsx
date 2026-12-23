'use client';
// New back office — « Modération »: small parts shared by the tabs (shop filter, sheet frame, sentence above a list).
import type { AdminWorkspaceRowDto } from '@djaber/shared';
import { SideSheet } from '@djaber/ui';
import { useMemo, type ComponentProps, type ReactNode } from 'react';
import type { AdminFilter } from '@/features/admin/list-kit';
import type { TrustLevelDialog } from '@/features/admin/workspaces/dialogs';
import { useT } from '@/lib/i18n';
import type { ListController } from '@/lib/use-list-state';
import { useBoRelationFilter } from '../relation-filter';
import { sheetNeighbours } from './logic';

/**
 * « Boutique » filter (`workspaceId`): the shops of the platform, searched on the server as the administrator types
 * (`useBoRelationFilter`, `GET /admin/bo/lookup/workspace`). The chip names the shop, also on a link that arrives with
 * `?workspaceId=`. `_known` is kept for the callers: the names now come from the lookup.
 */
export function useShopFilter(list: ListController, _known?: readonly ({ id: string; name: string } | null | undefined)[]): AdminFilter {
  const t = useT();
  return useBoRelationFilter(list, { key: 'workspaceId', label: t('bo.moderation.filter.shop'), entity: 'workspace' });
}

/** The sections of « Tous les filtres » in Modération: one per record a filter belongs to. */
export function useModGroups() {
  const t = useT();
  return useMemo(
    () => ({
      shop: t('bo.moderation.group.shop'),
      product: t('bo.moderation.group.product'),
      ai: t('bo.moderation.group.ai'),
      report: t('bo.moderation.group.report'),
      appeal: t('bo.moderation.group.appeal'),
      decision: t('bo.moderation.group.decision'),
      follow: t('bo.moderation.group.follow'),
      rule: t('bo.moderation.group.rule'),
    }),
    [t],
  );
}

type DialogShop = NonNullable<ComponentProps<typeof TrustLevelDialog>['ws']>;
/**
 * The shop a workspace dialog of the old admin acts on (« Suspendre », « Réactiver », « Niveau de confiance »). Those three
 * read its id, its name and its trust level only; the plan and the credits of the full row are not read by them.
 */
export const dialogShop = (s: { id: string; name: string; trustLevel: string }): DialogShop => ({ id: s.id, name: s.name, trustLevel: s.trustLevel as AdminWorkspaceRowDto['trustLevel'] }) as DialogShop;

/** Side sheet of the row in `?sheet=`: title, « Précédent / Suivant » over the rows of the page, the panel inside. */
export function RowSheet({ list, ids, title, subtitle, headerAction, children, testId, width = 460 }: { list: ListController; ids: readonly string[]; title: string; subtitle?: ReactNode; headerAction?: ReactNode; children: ReactNode; /** px; the product sheet is wider (photos, variants) */ width?: 460 | 540; testId: string }) {
  const t = useT();
  const current = list.state.sheet;
  const nav = sheetNeighbours(ids, current);
  return (
    <SideSheet
      open={!!current}
      onClose={() => list.openSheet(null)}
      title={title}
      subtitle={subtitle}
      headerAction={headerAction}
      width={width}
      closeLabel={t('action.close')}
      nav={{
        onPrev: nav.prev ? () => list.openSheet(nav.prev) : undefined,
        onNext: nav.next ? () => list.openSheet(nav.next) : undefined,
        prevLabel: t('admin.common.prev'),
        nextLabel: t('admin.common.next'),
        position: nav.position ?? undefined,
      }}
    >
      <div data-testid={testId}>{children}</div>
    </SideSheet>
  );
}

/** The sentence above a list (« 2 boutiques proposées à la suspension · 5 sous surveillance »). */
export function Lead({ children }: { children: ReactNode }) {
  return <p className="text-[14px] text-text-secondary">{children}</p>;
}
