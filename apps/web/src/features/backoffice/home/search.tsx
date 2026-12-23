'use client';
// « Chercher partout » (Figma BO-01b `1164:48923`, docs/specs/15-back-office-v3.md §5.1): one field for shops, people,
// pages, tickets and invoices. Ctrl K (⌘ K) opens it from every screen of the back office; ↑ ↓ choose, Enter opens.
import { BO_HOME_SEARCH_PER_GROUP, type BoHomeSearchDto } from '@djaber/shared';
import { Dialog, Ltr, SearchInput, Skeleton } from '@djaber/ui';
import { useEffect, useMemo, useState } from 'react';
import { AdminQueryError } from '@/features/admin/admin-page';
import { useAdminGet } from '@/features/admin/api';
import { usePlatform } from '@/features/admin/platform';
import { useFormats } from '@/features/admin/ui';
import { useRouter } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { moveChoice, searchItems, SEARCH_GROUPS, type SearchItem } from './logic';

const OPEN_EVENT = 'bo:search';
/** Opens the search from a button of a screen. */
export const openBoSearch = () => window.dispatchEvent(new Event(OPEN_EVENT));

export function BoSearch() {
  const t = useT();
  const f = useFormats();
  const router = useRouter();
  const { can } = usePlatform();
  const allowed = can('admin.overview.read');
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [choice, setChoice] = useState(-1);
  const term = q.trim();
  const ready = open && allowed && term.length >= 2;
  const query = useAdminGet<BoHomeSearchDto>(ready ? '/admin/bo/home/search' : null, { q: term });
  const items = useMemo(() => searchItems(ready ? query.data : undefined), [ready, query.data]);

  useEffect(() => {
    if (!allowed) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(true);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(OPEN_EVENT, onOpen);
    };
  }, [allowed]);
  // a new search starts from the first result; a closed dialog forgets the last one
  useEffect(() => setChoice(-1), [term]);
  useEffect(() => {
    if (!open) setQ('');
  }, [open]);

  const go = (item: SearchItem) => {
    setOpen(false);
    router.push(item.href);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setChoice((c) => moveChoice(c, e.key === 'ArrowDown' ? 1 : -1, items.length));
    } else if (e.key === 'Enter') {
      const item = items[choice] ?? (items.length === 1 ? items[0] : undefined);
      if (item) {
        e.preventDefault();
        go(item);
      }
    }
  };
  const label = (prefix: string, value: string | null) => (!value ? null : t.has(`${prefix}.${value}`) ? t(`${prefix}.${value}`) : value);
  const sub = (item: SearchItem): (string | null)[] => {
    switch (item.group) {
      case 'shops':
        return [item.row.planName, label('enum.Workspace.status', item.row.status === 'active' ? null : item.row.status), label('enum.Subscription.status', item.row.subscriptionStatus === 'active' ? null : item.row.subscriptionStatus)];
      case 'accounts':
        return [item.row.shop ? t('bo.home.search.account.of', { role: label('enum.Membership.role', item.row.shop.role) ?? item.row.shop.role, shop: item.row.shop.name }) : t('bo.home.search.account.noShop'), item.row.email, item.row.blocked ? t('bo.home.search.account.blocked') : null];
      case 'pages':
        return [item.row.workspace.name, label('enum.Channel.status', item.row.status)];
      case 'tickets':
        return [item.row.workspace?.name ?? null, t(`bo.home.search.ticket.${item.row.status}`)];
      case 'invoices':
        return [item.row.workspace.name, f.money(item.row.amount), label('enum.Invoice.status', item.row.status)];
    }
  };
  const title = (item: SearchItem): string => {
    switch (item.group) {
      case 'shops':
        return item.row.name;
      case 'accounts':
        return item.row.name;
      case 'pages':
        return `${item.row.name} (${label('channels.platform', item.row.platform) ?? item.row.platform})`;
      case 'tickets':
        return `${item.row.number} — ${item.row.subject}`;
      case 'invoices':
        return item.row.number;
    }
  };

  if (!allowed) return null;
  return (
    <Dialog open={open} onOpenChange={setOpen} title={t('bo.home.search.title')} size="lg" closeLabel={t('action.close')}>
      {/* arrows and Enter are read here while the field keeps the focus */}
      <div className="flex flex-col gap-3" onKeyDown={onKeyDown} data-testid="bo-search">
        <SearchInput value={q} onChange={setQ} label={t('bo.home.search.title')} placeholder={t('bo.home.search.placeholder')} clearLabel={t('bo.home.search.clear')} debounceMs={250} />
        <div className="max-h-[52vh] min-h-24 overflow-y-auto" aria-live="polite">
          {term.length < 2 ? (
            <p className="px-1 py-6 text-center ts-label-meta text-text-muted">{t('bo.home.search.short')}</p>
          ) : query.isPending ? (
            <div className="flex flex-col gap-2 py-1" aria-busy>
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-11 w-full" />
              ))}
            </div>
          ) : query.isError ? (
            <AdminQueryError error={query.error} onRetry={() => void query.refetch()} />
          ) : items.length === 0 ? (
            <p className="px-1 py-6 text-center ts-label-meta text-text-muted" data-testid="bo-search-empty">
              {t('bo.home.search.empty', { q: term })}
            </p>
          ) : (
            <ul role="listbox" aria-label={t('bo.home.search.results')} className="flex flex-col">
              {SEARCH_GROUPS.map((group) => {
                const rows = items.filter((x) => x.group === group);
                if (!rows.length) return null;
                return (
                  <li key={group} role="presentation">
                    <div className="px-1 pb-1 pt-3 ts-label-micro uppercase tracking-[0.18em] text-text-muted">
                      {t(`bo.home.search.group.${group}`)}
                      {rows.length >= BO_HOME_SEARCH_PER_GROUP ? <span className="ms-2 normal-case tracking-normal">{t('bo.home.search.first', { count: rows.length })}</span> : null}
                    </div>
                    <ul role="presentation">
                      {rows.map((item) => {
                        const index = items.indexOf(item);
                        const active = index === choice;
                        return (
                          <li key={`${item.group}:${item.id}`} role="option" aria-selected={active}>
                            <button
                              type="button"
                              onClick={() => go(item)}
                              onMouseEnter={() => setChoice(index)}
                              data-testid={`bo-search-${item.group}`}
                              className={`flex w-full items-center gap-3 rounded-card px-2 py-2 text-start ${active ? 'bg-ink-raised' : 'hover:bg-ink-raised'}`}
                            >
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[13px] text-text-primary">{item.group === 'invoices' || item.group === 'tickets' ? <Ltr>{title(item)}</Ltr> : title(item)}</span>
                                <span className="block truncate ts-label-meta text-text-muted">{sub(item).filter(Boolean).join(' · ')}</span>
                              </span>
                              <span className="shrink-0 rounded border border-line-edge px-1.5 py-0.5 ts-label-micro uppercase text-accent-inbound">{t(`bo.home.search.tag.${item.group}`)}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <p className="border-s-2 border-accent-inbound ps-3 ts-label-meta text-text-muted">{t('bo.home.search.hint')}</p>
      </div>
    </Dialog>
  );
}
