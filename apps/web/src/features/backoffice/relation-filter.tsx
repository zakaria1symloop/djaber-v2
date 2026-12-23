'use client';
// Filters by relation (docs/specs/15-back-office-v3.md §3): a list of the back office filters on its real relations — the
// shop, its owner, the offer, the wilaya, the page, the agent, the product… The filter lists RECORDS, searched on the
// server as the administrator types (`GET /admin/bo/lookup/:entity`), not a fixed set of words. The address keeps the
// ids; the names of the chosen records are asked back with `ids`, so a link someone shared shows names, not ids.
import { BO_LOOKUP_LIMIT, type BoLookupEntity, type BoLookupOptionDto } from '@djaber/shared';
import { FilterCheckList } from '@djaber/ui';
import { useState } from 'react';
import { useAdminGet } from '@/features/admin/api';
import type { AdminFilter } from '@/features/admin/list-kit';
import { useT } from '@/lib/i18n';
import { filterList } from '@/lib/list-state';
import type { ListController } from '@/lib/use-list-state';

export type BoRelation = {
  /** name of the filter in the address and in the query of the list (`workspaceId`, `ownerId`, `planId`…) */
  key: string;
  label: string;
  entity: BoLookupEntity;
  /** several records at once (the list's spec declares the filter as a `list`); one by default */
  multi?: boolean;
  /** narrows products, categories, pages, agents and members to one shop · communes to one wilaya */
  workspaceId?: string | null;
  wilayaId?: string | null;
};

const text = (o: BoLookupOptionDto) => (o.hint ? `${o.label} · ${o.hint}` : o.label);

function RelationBody({ list, r }: { list: ListController; r: BoRelation }) {
  const t = useT();
  const [q, setQ] = useState('');
  const chosen = filterList(list.state, r.key);
  const found = useAdminGet<BoLookupOptionDto[]>(`/admin/bo/lookup/${r.entity}`, {
    ...(q.trim() ? { q: q.trim() } : {}),
    ...(chosen.length ? { ids: chosen.join(',') } : {}),
    ...(r.workspaceId ? { workspaceId: r.workspaceId } : {}),
    ...(r.wilayaId ? { wilayaId: r.wilayaId } : {}),
  });
  const options = found.data ?? [];
  return (
    <div className="flex w-72 max-w-full flex-col gap-1.5" data-testid={`bo-relation-${r.key}`}>
      <FilterCheckList
        options={options.map((o) => ({ value: o.id, label: text(o) }))}
        value={chosen}
        onChange={(next) => {
          // one record: the last one ticked replaces the previous one
          const value = r.multi ? next : next.filter((v) => !chosen.includes(v)).slice(-1);
          list.setFilter(r.key, r.multi ? (value.length ? value : null) : (value[0] ?? null));
        }}
        searchPlaceholder={t('bo.filter.relation.search', { what: r.label })}
        onSearch={setQ}
        emptyLabel={found.isPending ? t('bo.filter.relation.loading') : t('bo.filter.relation.none')}
        maxHeight={260}
      />
      {options.length >= BO_LOOKUP_LIMIT ? <p className="ts-label-micro text-text-muted">{t('bo.filter.relation.more')}</p> : null}
    </div>
  );
}

/** Names of the chosen records, for the active chip (asked once per set of ids). */
function useChosenNames(list: ListController, r: BoRelation): string | undefined {
  const chosen = filterList(list.state, r.key);
  const names = useAdminGet<BoLookupOptionDto[]>(chosen.length ? `/admin/bo/lookup/${r.entity}` : null, { ids: chosen.join(','), ...(r.workspaceId ? { workspaceId: r.workspaceId } : {}) });
  if (!chosen.length) return undefined;
  const byId = new Map((names.data ?? []).map((o) => [o.id, o.label]));
  return chosen.map((id) => byId.get(id) ?? '…').join(', ');
}

/**
 * One relation filter, ready for `AdminFilterBar` (`quick` or `panel`). A hook: call it once per relation, in the same
 * order at every render. The list's spec declares `key` as `text` (one record) or `list` (`multi`).
 */
export function useBoRelationFilter(list: ListController, r: BoRelation): AdminFilter {
  const chip = useChosenNames(list, r);
  return {
    kind: 'custom',
    key: r.key,
    label: r.label,
    render: () => <RelationBody list={list} r={r} />,
    active: filterList(list.state, r.key).length,
    chip,
    clear: () => list.setFilter(r.key, null),
  };
}
