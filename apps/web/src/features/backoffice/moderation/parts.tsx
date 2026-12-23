'use client';
// New back office — « Modération »: small parts shared by the tabs (shop filter, sheet frame, sentence above a list).
import type { AdminWorkspaceRowDto } from '@djaber/shared';
import { SideSheet } from '@djaber/ui';
import { useState, type ComponentProps, type ReactNode } from 'react';
import type { AdminFilter } from '@/features/admin/list-kit';
import { WorkspacePicker } from '@/features/admin/pickers';
import type { TrustLevelDialog } from '@/features/admin/workspaces/dialogs';
import { useT } from '@/lib/i18n';
import { filterText } from '@/lib/list-state';
import type { ListController } from '@/lib/use-list-state';
import { sheetNeighbours } from './logic';

/**
 * « Boutique » filter (`workspaceId`): a searched picker of the shops. The chip names the shop — from the pick, else from
 * a row of the list (a link that arrives with `?workspaceId=`), never a piece of its id when a name is known.
 */
export function useShopFilter(list: ListController, known: readonly ({ id: string; name: string } | null | undefined)[]): AdminFilter {
  const t = useT();
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const id = filterText(list.state, 'workspaceId');
  const label = picked ?? known.find((w) => w?.id === id)?.name;
  return {
    kind: 'custom',
    key: 'workspaceId',
    label: t('bo.moderation.filter.shop'),
    active: id ? 1 : 0,
    chip: label ?? id.slice(0, 8),
    clear: () => list.setFilter('workspaceId', null),
    render: () => (
      <WorkspacePicker
        value={id || null}
        initialLabel={label}
        onChange={(v, w) => {
          setPicked(w?.name);
          list.setFilter('workspaceId', v);
        }}
      />
    ),
  };
}

type DialogShop = NonNullable<ComponentProps<typeof TrustLevelDialog>['ws']>;
/**
 * The shop a workspace dialog of the old admin acts on (« Suspendre », « Réactiver », « Niveau de confiance »). Those three
 * read its id, its name and its trust level only; the plan and the credits of the full row are not read by them.
 */
export const dialogShop = (s: { id: string; name: string; trustLevel: string }): DialogShop => ({ id: s.id, name: s.name, trustLevel: s.trustLevel as AdminWorkspaceRowDto['trustLevel'] }) as DialogShop;

/** Side sheet of the row in `?sheet=`: title, « Précédent / Suivant » over the rows of the page, the panel inside. */
export function RowSheet({ list, ids, title, subtitle, headerAction, children, testId }: { list: ListController; ids: readonly string[]; title: string; subtitle?: ReactNode; headerAction?: ReactNode; children: ReactNode; testId: string }) {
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
      width={460}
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
