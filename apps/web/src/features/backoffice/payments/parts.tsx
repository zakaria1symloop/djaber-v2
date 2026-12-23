'use client';
// Small pieces shared by the tabs of « Paiements »: the shop cell and its filter, the way of paying in words, the open
// invoice sheet in the URL (`?sheet=<invoice id>`), opening an invoice PDF.
import type { AdminInvoiceRowDto } from '@djaber/shared';
import { MonoChip, Pill, toast } from '@djaber/ui';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, type ReactNode } from 'react';
import type { AdminFilter } from '@/features/admin/list-kit';
import { WorkspacePicker } from '@/features/admin/pickers';
import { AdminPill } from '@/features/admin/ui';
import { openPdf } from '@/features/billing/api';
import { Link } from '@/i18n/navigation';
import { apiBlob } from '@/lib/api';
import type { TFunction } from '@/lib/i18n';
import { filterText } from '@/lib/list-state';
import type { ListController } from '@/lib/use-list-state';
import { invoicePill, partlyPaid } from './logic';

/** The record of a shop in the back office (Boutiques › the shop). */
export const shopHref = (workspaceId: string) => `/backoffice/shops/${workspaceId}`;

/** Shop name (a link to its record) over a small grey line (its owner, its plan…). */
export function ShopCell({ id, name, sub }: { id: string; name: string; sub?: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-col">
      <Link href={shopHref(id)} className="truncate font-medium hover:underline" onClick={(e) => e.stopPropagation()}>
        {name}
      </Link>
      {sub ? <span className="truncate ts-label-meta uppercase text-text-muted">{sub}</span> : null}
    </span>
  );
}

/** Names of the shops met on the screen: the chip of the « Boutique » filter reads a name, not an identifier. */
const shopNames = new Map<string, string>();
export const rememberShop = (id: string, name: string) => void shopNames.set(id, name);

/** « Boutique » — a real picker (`GET /admin/workspaces?q`), the chosen shop lives in the URL as `workspaceId`. */
export function shopFilter(t: TFunction, list: ListController, known: readonly { id: string; name: string }[] = []): Extract<AdminFilter, { kind: 'custom' }> {
  for (const k of known) shopNames.set(k.id, k.name);
  const id = filterText(list.state, 'workspaceId');
  const name = id ? shopNames.get(id) : undefined;
  return {
    kind: 'custom',
    key: 'workspaceId',
    label: t('bo.payments.col.shop'),
    active: id ? 1 : 0,
    chip: name ?? id.slice(0, 8),
    clear: () => list.setFilter('workspaceId', null),
    render: () => (
      <WorkspacePicker
        value={id || null}
        initialLabel={name}
        onChange={(next, w) => {
          if (w) shopNames.set(w.id, w.name);
          list.setFilter('workspaceId', next);
        }}
      />
    ),
  };
}

/** `manual_ccp` ⇒ « CCP », `cib` ⇒ « Carte CIB », `chargily` ⇒ « Carte (Chargily) »; an unknown code is shown as it is. */
export const methodLabel = (t: TFunction, method: string | null | undefined): string => (!method ? '—' : t.has(`bo.payments.method.${method}`) ? t(`bo.payments.method.${method}`) : method);
export const PAYMENT_METHODS = ['cib', 'edahabia', 'manual_transfer', 'manual_ccp', 'manual_cash', 'google_play', 'app_store'] as const;
export const INVOICE_STATUSES = ['upcoming', 'unpaid', 'paid', 'void', 'refunded'] as const;
export const INVOICE_KINDS = ['subscription', 'credit_pack', 'manual'] as const;

/** State of an invoice: dunning stage or status, and « Partiel » when a payment covered a part of it. */
export function InvoiceState({ invoice, t }: { invoice: Pick<AdminInvoiceRowDto, 'status' | 'dunningStage' | 'amount' | 'remaining'>; t: TFunction }) {
  const pill = invoicePill(invoice);
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <AdminPill group={pill.group} value={pill.value}>
        {t(`enum.${pill.group}.${pill.value}`)}
      </AdminPill>
      {partlyPaid(invoice) ? <Pill tone="warning">{t('admin.subs.partial')}</Pill> : null}
    </span>
  );
}

/** A plan as the frames draw it: a small mono chip. */
export function PlanChip({ name }: { name: string }) {
  return <MonoChip>{name}</MonoChip>;
}

/**
 * The invoice sheet of the screen, kept in the URL (`?sheet=<invoice id>`): opening it is a history entry (Back closes
 * it), a shared link opens the same invoice. Every other parameter (tab, filters, sort, page) is kept.
 */
export function useInvoiceSheet(): [string | null, (id: string | null) => void] {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const current = params.get('sheet') || null;
  const open = useCallback(
    (id: string | null) => {
      const p = new URLSearchParams(params.toString());
      if (id) p.set('sheet', id);
      else p.delete('sheet');
      const qs = p.toString();
      const url = qs ? `${pathname}?${qs}` : pathname;
      if (id && !current) router.push(url, { scroll: false });
      else router.replace(url, { scroll: false });
    },
    [params, router, pathname, current],
  );
  return [current, open];
}

/** Opens the PDF of an invoice (the merchant's document) in a new tab; a failure is said in a toast. */
export const openInvoicePdf = (t: TFunction, invoice: { id: string; number: string }) =>
  void openPdf(() => apiBlob(`/admin/invoices/${invoice.id}/pdf`), `${invoice.number}.pdf`).catch(() => toast({ tone: 'danger', message: t('admin.subs.pdfError') }));
