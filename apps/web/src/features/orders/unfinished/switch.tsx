'use client';
// « Commandes » | « Non finalisées (n) » — the two lists of the Orders section (ORD-13). The number = the rows to handle.
import { formatNumber } from '@djaber/shared';
import { cn, Ltr } from '@djaber/ui';
import { Link } from '@/i18n/navigation';
import { useT } from '@/lib/i18n';
import { useUnfinishedStats } from './api';

export function OrdersSwitch({ current }: { current: 'orders' | 'unfinished' }) {
  const t = useT();
  const open = useUnfinishedStats().data?.open;
  const item = (key: 'orders' | 'unfinished', href: string, label: string, n?: number) => (
    <Link
      href={href}
      aria-current={current === key ? 'page' : undefined}
      data-view={key}
      className={cn('inline-flex h-10 items-center gap-2 whitespace-nowrap border-b-2 px-1 text-[14px]', current === key ? 'border-white font-medium text-text-primary' : 'border-transparent text-text-secondary hover:text-text-primary')}
    >
      {label}
      {n ? <Ltr className="rounded-[4px] bg-accent-starred/15 px-1.5 py-0.5 text-[12px] tabular-nums text-accent-starred">{formatNumber(n)}</Ltr> : null}
    </Link>
  );
  return (
    <nav aria-label={t('orders.unfinished.switch')} className="flex gap-5 overflow-x-auto border-b border-line-hairline">
      {item('orders', '/orders', t('nav.orders'))}
      {item('unfinished', '/orders/unfinished', t('orders.unfinished.short'), open)}
    </nav>
  );
}
