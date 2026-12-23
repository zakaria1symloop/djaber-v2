'use client';
// Small pieces shared by the tabs of « Paiements »: the shop cell (picture, name, one line), the sections of « Tous les
// filtres », the way of paying in words, the open invoice sheet in the URL (`?sheet=<invoice id>`), opening an invoice PDF.
import type { AdminInvoiceRowDto } from '@djaber/shared';
import { MonoChip, Pill, toast } from '@djaber/ui';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo, type ReactNode } from 'react';
import { AdminPill, shortName } from '@/features/admin/ui';
import { BoIdentity, BoThumb } from '@/features/backoffice/kit';
import { openPdf } from '@/features/billing/api';
import { Link } from '@/i18n/navigation';
import { apiBlob } from '@/lib/api';
import { useT, type TFunction } from '@/lib/i18n';
import { invoicePill, partlyPaid } from './logic';

/** The record of a shop in the back office (Boutiques › the shop). */
export const shopHref = (workspaceId: string) => `/backoffice/shops/${workspaceId}`;

/** The shop of a row: its picture, its name (a link to its record) and one small line (its owner, its plan, who bought…). */
export function ShopCell({ id, name, logoUrl, sub }: { id: string; name: string; logoUrl?: string | null; sub?: ReactNode }) {
  return (
    <Link href={shopHref(id)} className="block min-w-0 max-w-[260px] hover:underline" onClick={(e) => e.stopPropagation()}>
      <BoIdentity name={name} sub={sub} src={logoUrl} />
    </Link>
  );
}

/** A person of Djaber's team in a cell: the photo (or the initials) before the short name. */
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

/**
 * The sections of « Tous les filtres » on the five lists (BO-00b): each filter sits under the record it belongs to — the
 * subscription, the invoice, the purchase, the promo code, the payment, the shop.
 */
export function usePaymentGroups() {
  const t = useT();
  return useMemo(
    () => ({
      subscription: t('bo.payments.group.subscription'),
      invoice: t('bo.payments.group.invoice'),
      purchase: t('bo.payments.group.purchase'),
      promo: t('bo.payments.group.promo'),
      payment: t('bo.payments.group.payment'),
      shop: t('bo.payments.group.shop'),
    }),
    [t],
  );
}

/** `manual_ccp` ⇒ « CCP », `cib` ⇒ « Carte CIB », `chargily` ⇒ « Carte (Chargily) »; an unknown code is shown as it is. */
export const methodLabel = (t: TFunction, method: string | null | undefined): string => (!method ? '—' : t.has(`bo.payments.method.${method}`) ? t(`bo.payments.method.${method}`) : method);
export const PAYMENT_METHODS = ['cib', 'edahabia', 'manual_transfer', 'manual_ccp', 'manual_cash', 'google_play', 'app_store'] as const;
/** How a shop pays its subscription: by card on the site (through one of the two card gateways), or by hand (transfer, CCP, cash — recorded by an administrator). */
export const SUBSCRIPTION_PROVIDERS = ['slickpay', 'chargily', 'manual'] as const;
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
