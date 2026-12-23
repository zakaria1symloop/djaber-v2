'use client';
// New back office — « Modération », tab « Mots, marques et numéros interdits » (Figma BO-04h `1160:51063`; 15 §5.3): what
// the automatic rules refuse before anybody reads a product. The sub-lists live in `?list=` and each one is ONE table:
//  · forbidden words, protected brands, forbidden / sensitive categories, reference prices — the lists of the local rules
//    (`GET /admin/bo/moderation/rules`; add / switch off / delete on the audited routes `admin/moderation/rules`,
//    `admin.moderation.write`);
//  · blocked numbers — the platform blacklist (`GET /admin/blacklist`; add / remove with a reason, `admin.safety.write`);
//  · automatic rules — the three rules the platform runs by itself, read only (`GET /admin/safety/auto-rules`).
// The words the AI may not write in its answers are a list saved as a whole: its sheet of the old admin opens from here.
import { ModerationRuleKindValues, type BlacklistRowDto, type ModerationRuleDto, type ModerationRuleKind, type SafetyAutoRuleDto } from '@djaber/shared';
import { ActionsMenu, Button, Card, DataTable, EmptyState, Input, MoneyInput, PillTabs, Pill, toast, type Column, type MenuAction } from '@djaber/ui';
import { useMutation } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { ListLoading } from '@/components/global-states';
import { AdminQueryError } from '@/features/admin/admin-page';
import { useAdminList } from '@/features/admin/api';
import { AdminDialog, useOnOpen } from '@/features/admin/dialog-kit';
import { AdminFilterBar, AdminListBody, type AdminFilter } from '@/features/admin/list-kit';
import { usePlatform } from '@/features/admin/platform';
import { Money, Num, shortName, useFormats } from '@/features/admin/ui';
import { modApi, useModerationRefresh } from '@/features/admin-moderation/api';
import { MULTILINGUAL_KINDS, RULE_LOCALES, ruleKey, type RuleLocale } from '@/features/admin-moderation/rules-logic';
import { useAutoRules, useBlacklist } from '@/features/admin-safety/api';
import { BlacklistAddDialog, BlacklistRevokeDialog, BlockedWordsSheet } from '@/features/admin-safety/sheets';
import { usePathname, useRouter } from '@/i18n/navigation';
import { errorMessage } from '@/lib/forms';
import { useT } from '@/lib/i18n';
import { filterText } from '@/lib/list-state';
import { useListState } from '@/lib/use-list-state';
import { useBoModerationSummary } from './api';
import { BO_MOD_PATH, NUMBERS_SPEC, RULE_LIST_KINDS, RULE_LISTS, ruleListCount, ruleListHref, ruleListOf, RULES_SPEC, rulesQuery, type RuleList } from './logic';
import { Lead, useModGroups } from './parts';

const isMultilingual = (k: ModerationRuleKind) => (MULTILINGUAL_KINDS as readonly string[]).includes(k);

export function RulesTab() {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const { can } = usePlatform();
  const canSafety = can('admin.safety.read');
  const which = ruleListOf(useSearchParams().get('list'));
  const summary = useBoModerationSummary();
  const numbers = useBlacklist({ active: true, page: 1, pageSize: 25 }, canSafety);
  const auto = useAutoRules(canSafety);
  const [wordsOpen, setWordsOpen] = useState(false);
  // the two lists of the reports area are left out for a role that cannot read them
  const lists = RULE_LISTS.filter((k) => canSafety || (k !== 'numbers' && k !== 'auto'));
  const current = lists.includes(which) ? which : lists[0]!;
  const count = (k: RuleList) => (k === 'numbers' ? (numbers.data?.total ?? null) : k === 'auto' ? (auto.data?.length ?? null) : ruleListCount(k, summary.data));
  return (
    <div className="flex flex-col gap-4" data-testid="bo-moderation-tab-rules">
      <div className="flex flex-wrap items-center gap-3">
        <Lead>{t('bo.moderation.rules.lead')}</Lead>
        {canSafety ? (
          <Button size="sm" variant="ghost" className="ms-auto" onClick={() => setWordsOpen(true)} data-testid="bo-moderation-rules-ai-words">
            {t('bo.moderation.rules.aiWords')}
          </Button>
        ) : null}
      </div>
      <PillTabs label={t('bo.moderation.rules.lists')} value={current} onChange={(k) => router.replace(ruleListHref(pathname, k as RuleList), { scroll: false })} tabs={lists.map((k) => ({ key: k, label: t(`bo.moderation.rules.list.${k}`), count: count(k) }))} />
      {current === 'numbers' ? <NumbersList /> : current === 'auto' ? <AutoRulesList query={auto} /> : <RuleEntries key={current} which={current} />}
      {canSafety ? <BlockedWordsSheet open={wordsOpen} onClose={() => setWordsOpen(false)} canWrite={can('admin.safety.write')} /> : null}
    </div>
  );
}

// --- words, brands, categories, reference prices --------------------------------------------------------------------------------
function RuleEntries({ which }: { which: RuleList }) {
  const t = useT();
  const f = useFormats();
  const { can } = usePlatform();
  const canWrite = can('admin.moderation.write');
  const kinds = RULE_LIST_KINDS[which];
  const list = useListState(RULES_SPEC);
  const query = useAdminList<ModerationRuleDto>(`${BO_MOD_PATH}/rules`, rulesQuery(which, list.apiQuery()));
  const refresh = useModerationRefresh();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<ModerationRuleDto | null>(null);
  const multilingual = kinds.some(isMultilingual);

  const toggle = async (r: ModerationRuleDto) => {
    try {
      await modApi.patchRule(r.id, { isActive: !r.isActive });
      toast({ tone: 'success', message: t(r.isActive ? 'bo.moderation.rules.toast.off' : 'bo.moderation.rules.toast.on', { value: r.value }) });
    } catch (e) {
      toast({ tone: 'danger', message: errorMessage(e, t) });
    }
    void refresh();
  };

  const g = useModGroups();
  const quick: AdminFilter[] = [
    ...(kinds.length > 1 ? [{ kind: 'multi' as const, key: 'kind', group: g.rule, label: t('adminMod.rules.kind'), options: kinds.map((k) => ({ value: k as string, label: t(`adminMod.rules.kind.${k}`) })) }] : []),
    ...(multilingual ? [{ kind: 'multi' as const, key: 'locale', group: g.rule, label: t('bo.moderation.rules.col.locale'), options: [...RULE_LOCALES.map((l) => ({ value: l as string, label: t(`bo.moderation.rules.locale.${l}`) })), { value: 'none', label: t('bo.moderation.rules.locale.none') }] }] : []),
    {
      kind: 'single',
      key: 'active', group: g.rule,
      label: t('bo.moderation.rules.col.state'),
      options: [
        { value: 'true', label: t('bo.moderation.rules.state.on') },
        { value: 'false', label: t('bo.moderation.rules.state.off') },
      ],
    },
  ];
  const menu = (r: ModerationRuleDto): MenuAction[] => [
    { key: 'toggle', label: t(r.isActive ? 'bo.moderation.rules.action.off' : 'bo.moderation.rules.action.on'), onSelect: () => void toggle(r), primary: true },
    { key: 'delete', label: t('action.delete'), onSelect: () => setRemoving(r), destructive: true, separated: true },
  ];
  const columns: Column<ModerationRuleDto>[] = [
    { key: 'value', header: t(`bo.moderation.rules.col.value.${which}`), sortKey: 'value', hideable: false, className: 'max-w-[360px]', cell: (r) => <span dir="auto">{r.value}</span> },
    ...(kinds.length > 1 ? [{ key: 'kind', header: t('adminMod.rules.kind'), sortKey: 'kind', cell: (r: ModerationRuleDto) => t(`adminMod.rules.kind.${r.kind}`) }] : []),
    ...(multilingual ? [{ key: 'locale', header: t('bo.moderation.rules.col.locale'), sortKey: 'locale', cell: (r: ModerationRuleDto) => t(`bo.moderation.rules.locale.${r.locale ?? 'none'}`) }] : []),
    ...(which === 'prices' ? [{ key: 'referencePrice', header: t('adminMod.rules.price'), sortKey: 'referencePrice', align: 'end' as const, cell: (r: ModerationRuleDto) => <Money value={r.referencePrice} /> }] : []),
    { key: 'isActive', header: t('bo.moderation.rules.col.state'), sortKey: 'isActive', cell: (r) => <Pill tone={r.isActive ? 'success' : 'neutral'}>{t(r.isActive ? 'bo.moderation.rules.state.on' : 'bo.moderation.rules.state.off')}</Pill> },
    { key: 'createdBy', header: t('bo.moderation.rules.col.addedBy'), hideBelow: 'lg', cell: (r) => shortName(r.createdBy) || '—' },
    { key: 'updatedAt', header: t('bo.moderation.rules.col.updated'), sortKey: 'updatedAt', align: 'end', hideBelow: 'lg', cell: (r) => <span className="whitespace-nowrap">{f.short(r.updatedAt)}</span> },
  ];
  const active = filterText(list.state, 'active');
  return (
    <>
      <AdminFilterBar
        list={list}
        search={t(`bo.moderation.rules.search.${which}`)}
        quick={quick}
        count={query.data ? t('bo.moderation.rules.count', { count: query.data.total }) : undefined}
        end={
          canWrite ? (
            <Button variant="primary" onClick={() => setAdding(true)} data-testid="bo-moderation-rules-add">
              {t('action.add')}
            </Button>
          ) : undefined
        }
      />
      <AdminListBody<ModerationRuleDto>
        query={query}
        list={list}
        columns={columns}
        rowKey={(r) => r.id}
        label={t(`bo.moderation.rules.list.${which}`)}
        entity={t('bo.moderation.rules.entity')}
        empty={{ title: t('adminMod.rules.empty'), description: canWrite ? t(`bo.moderation.rules.empty.${which}`) : t('adminMod.rules.readOnly'), action: canWrite ? { label: t('action.add'), onClick: () => setAdding(true) } : undefined }}
        filters={quick}
        rowActions={canWrite ? (r) => <ActionsMenu label={t('admin.common.actions')} actions={menu(r)} heading={r.value} /> : undefined}
        testId="bo-moderation-rules-list"
      />
      {!canWrite && (query.data?.total ?? 0) > 0 && !active ? <p className="ts-label-meta text-text-muted">{t('adminMod.rules.readOnly')}</p> : null}
      <RuleAddDialog open={adding} onClose={() => setAdding(false)} kinds={kinds} />
      <RuleDeleteDialog rule={removing} onClose={() => setRemoving(null)} />
    </>
  );
}

/** Adds an entry to a list of the local rules. Words and categories are entered in French, Arabic and English at once (one rule per language). */
function RuleAddDialog({ open, onClose, kinds }: { open: boolean; onClose: () => void; kinds: readonly ModerationRuleKind[] }) {
  const t = useT();
  const refresh = useModerationRefresh();
  const [kind, setKind] = useState<ModerationRuleKind>(kinds[0] ?? ModerationRuleKindValues[0]);
  const [value, setValue] = useState('');
  const [words, setWords] = useState<Record<RuleLocale, string>>({ fr: '', ar: '', en: '' });
  const [price, setPrice] = useState('');
  const [error, setError] = useState<string | null>(null);
  useOnOpen(open, () => {
    setKind(kinds[0] ?? ModerationRuleKindValues[0]);
    setValue('');
    setWords({ fr: '', ar: '', en: '' });
    setPrice('');
    setError(null);
  });
  const multilingual = isMultilingual(kind);
  const entries = useMemo(
    () => (multilingual ? RULE_LOCALES.filter((l) => words[l].trim()).map((l) => ({ locale: l as RuleLocale | null, value: words[l].trim() })) : value.trim() ? [{ locale: null, value: value.trim() }] : []),
    [multilingual, words, value],
  );
  const needsPrice = kind === 'price_reference';
  const create = useMutation({
    mutationFn: async () => {
      for (const e of entries) await modApi.createRule({ key: ruleKey(kind, e.value, e.locale), kind, value: e.value, locale: e.locale, referencePrice: needsPrice && price ? Number(price) : undefined, isActive: true });
    },
  });
  const submit = async () => {
    setError(null);
    try {
      await create.mutateAsync();
      toast({ tone: 'success', message: t('adminMod.rules.added') });
      void refresh();
      onClose();
    } catch (e) {
      setError(errorMessage(e, t));
      // with several languages, the ones written before the refusal are saved: the list shows them
      void refresh();
    }
  };
  const blocked = !entries.length ? t('adminMod.rules.addEmpty') : needsPrice && !price ? t('bo.moderation.rules.add.needsPrice') : null;
  return (
    <AdminDialog open={open} onClose={onClose} testId="bo-moderation-rule-add" size="sm" title={t('bo.moderation.rules.add.title')} context={t(`adminMod.rules.kind.${kind}`)} error={error} submitLabel={t('action.add')} onSubmit={() => void submit()} pending={create.isPending} disabled={!!blocked} disabledReason={blocked}>
      {kinds.length > 1 ? (
        <div role="radiogroup" aria-label={t('adminMod.rules.kind')} className="flex flex-wrap gap-1.5">
          {kinds.map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={kind === k}
              onClick={() => setKind(k)}
              className={kind === k ? 'rounded-full border border-white bg-white px-2.5 py-1 text-[12px] text-black' : 'rounded-full border border-line-hairline px-2.5 py-1 text-[12px] text-text-secondary hover:text-text-primary'}
            >
              {t(`adminMod.rules.kind.${k}`)}
            </button>
          ))}
        </div>
      ) : null}
      {multilingual ? (
        <>
          {RULE_LOCALES.map((l) => (
            <Input key={l} aria-label={t(`adminMod.rules.value.${l}`)} placeholder={t(`adminMod.rules.value.${l}`)} value={words[l]} onChange={(e) => setWords((w) => ({ ...w, [l]: e.target.value }))} maxLength={200} dir={l === 'ar' ? 'rtl' : 'ltr'} />
          ))}
          <p className="ts-label-meta text-text-muted">{t('adminMod.rules.multilingualHint')}</p>
        </>
      ) : (
        <Input aria-label={t('adminMod.rules.value')} placeholder={t('adminMod.rules.value')} value={value} onChange={(e) => setValue(e.target.value)} maxLength={200} />
      )}
      {needsPrice ? <MoneyInput aria-label={t('adminMod.rules.price')} value={price} onValueChange={setPrice} /> : null}
    </AdminDialog>
  );
}

function RuleDeleteDialog({ rule, onClose }: { rule: ModerationRuleDto | null; onClose: () => void }) {
  const t = useT();
  const refresh = useModerationRefresh();
  const [error, setError] = useState<string | null>(null);
  useOnOpen(!!rule, () => setError(null));
  const remove = useMutation({ mutationFn: (r: ModerationRuleDto) => modApi.deleteRule(r.id) });
  const submit = async () => {
    if (!rule) return;
    setError(null);
    try {
      await remove.mutateAsync(rule);
      toast({ tone: 'success', message: t('adminMod.rules.removed') });
      void refresh();
      onClose();
    } catch (e) {
      setError(errorMessage(e, t));
    }
  };
  return (
    <AdminDialog open={!!rule} onClose={onClose} testId="bo-moderation-rule-delete" size="sm" title={t('adminMod.rules.removeTitle')} context={rule ? `${t(`adminMod.rules.kind.${rule.kind}`)} · ${rule.value}` : undefined} error={error} submitLabel={t('action.delete')} onSubmit={() => void submit()} destructive pending={remove.isPending}>
      <p className="text-[14px] text-text-secondary">{t('bo.moderation.rules.delete.note')}</p>
    </AdminDialog>
  );
}

// --- blocked numbers (platform blacklist) ---------------------------------------------------------------------------------------
function NumbersList() {
  const t = useT();
  const f = useFormats();
  const { can } = usePlatform();
  const canWrite = can('admin.safety.write');
  const list = useListState(NUMBERS_SPEC);
  const state = filterText(list.state, 'active');
  // without the « État » filter the list shows the numbers blocked today (a number taken off the list is history)
  const query = useAdminList<BlacklistRowDto>('/admin/blacklist', list.apiQuery(state ? {} : { active: true }));
  const [adding, setAdding] = useState(false);
  const [revoking, setRevoking] = useState<BlacklistRowDto | null>(null);
  const g = useModGroups();
  const quick: AdminFilter[] = [
    {
      kind: 'single',
      key: 'active', group: g.rule,
      label: t('bo.moderation.rules.col.state'),
      options: [
        { value: 'true', label: t('bo.moderation.numbers.state.blocked') },
        { value: 'false', label: t('bo.moderation.numbers.state.revoked') },
      ],
    },
  ];
  const menu = (b: BlacklistRowDto): MenuAction[] => [
    b.revokedAt ? { key: 'revoke', label: t('adminSafety.blacklist.revoke'), disabledReason: t('bo.moderation.numbers.alreadyRevoked') } : { key: 'revoke', label: t('adminSafety.blacklist.revoke'), onSelect: () => setRevoking(b), primary: true },
  ];
  const columns: Column<BlacklistRowDto>[] = [
    { key: 'phone', header: t('bo.moderation.numbers.col.phone'), sortKey: 'phone', hideable: false, cell: (b) => <span dir="ltr" className="whitespace-nowrap tabular-nums">{b.phone}</span> },
    { key: 'reason', header: t('admin.common.reason'), className: 'max-w-[360px]', cell: (b) => <span className="line-clamp-2" dir="auto" title={b.reason}>{b.reason}</span> },
    { key: 'workspaceCount', header: t('bo.moderation.numbers.col.shops'), sortKey: 'workspaceCount', align: 'end', cell: (b) => <Num value={b.workspaceCount} /> },
    { key: 'state', header: t('bo.moderation.rules.col.state'), cell: (b) => <Pill tone={b.revokedAt ? 'neutral' : 'danger'}>{t(b.revokedAt ? 'bo.moderation.numbers.state.revoked' : 'bo.moderation.numbers.state.blocked')}</Pill> },
    { key: 'createdBy', header: t('bo.moderation.rules.col.addedBy'), hideBelow: 'lg', cell: (b) => shortName(b.createdBy) || '—' },
    { key: 'createdAt', header: t('bo.moderation.numbers.col.since'), sortKey: 'createdAt', align: 'end', cell: (b) => <span className="whitespace-nowrap">{f.short(b.createdAt)}</span> },
  ];
  return (
    <>
      <AdminFilterBar
        list={list}
        search={t('bo.moderation.numbers.search')}
        quick={quick}
        count={query.data ? t('bo.moderation.numbers.count', { count: query.data.total }) : undefined}
        end={
          canWrite ? (
            <Button variant="primary" onClick={() => setAdding(true)} data-testid="bo-moderation-numbers-add">
              {t('adminSafety.blacklist.add')}
            </Button>
          ) : undefined
        }
      />
      <AdminListBody<BlacklistRowDto>
        query={query}
        list={list}
        columns={columns}
        rowKey={(b) => b.id}
        label={t('bo.moderation.rules.list.numbers')}
        entity={t('bo.moderation.numbers.entity')}
        empty={{ title: t('adminSafety.blacklist.empty'), description: t('adminSafety.blacklist.context'), action: canWrite ? { label: t('adminSafety.blacklist.add'), onClick: () => setAdding(true) } : undefined }}
        filters={quick}
        rowActions={canWrite ? (b) => <ActionsMenu label={t('admin.common.actions')} actions={menu(b)} /> : undefined}
        testId="bo-moderation-numbers-list"
      />
      <BlacklistAddDialog open={adding} onClose={() => setAdding(false)} />
      <BlacklistRevokeDialog row={revoking} onClose={() => setRevoking(null)} />
    </>
  );
}

// --- automatic rules (read only) ------------------------------------------------------------------------------------------------
function AutoRulesList({ query }: { query: ReturnType<typeof useAutoRules> }) {
  const t = useT();
  const f = useFormats();
  const columns: Column<SafetyAutoRuleDto>[] = [
    { key: 'rule', header: t('bo.moderation.auto.col.rule'), cell: (r) => t(`adminSafety.rule.${r.key}`, { threshold: r.threshold, days: r.windowDays }) },
    { key: 'hits', header: t('bo.moderation.auto.col.hits'), align: 'end', cell: (r) => <Num value={r.hits30d} /> },
    { key: 'lastRun', header: t('bo.moderation.auto.col.lastRun'), align: 'end', cell: (r) => <span className="whitespace-nowrap">{f.shortTime(r.lastRunAt)}</span> },
  ];
  if (query.isPending)
    return (
      <Card>
        <ListLoading rows={3} columns={3} />
      </Card>
    );
  if (query.isError) return <AdminQueryError error={query.error} onRetry={() => void query.refetch()} />;
  const rows = query.data ?? [];
  return (
    <div className="flex flex-col gap-3" data-testid="bo-moderation-auto-list">
      <p className="ts-label-meta text-text-muted">{t('bo.moderation.auto.note')}</p>
      {rows.length ? (
        <DataTable<SafetyAutoRuleDto> label={t('bo.moderation.rules.list.auto')} columns={columns} rows={rows} rowKey={(r) => r.key} />
      ) : (
        <EmptyState title={t('bo.moderation.auto.empty')} />
      )}
    </div>
  );
}
