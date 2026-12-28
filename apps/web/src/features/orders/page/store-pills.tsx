'use client';
// CDC §8.4: where this order also exists (« Ma boutique · n° 128 »), docs/specs/16-store-connectors.md §6.
import type { OrderStoreRefDto } from '@djaber/shared';
import { Pill } from '@djaber/ui';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useWorkspaceId } from '@/lib/session';

export function OrderStorePills({ orderId, version }: { orderId: string; version: number }) {
  const t = useT();
  const ws = useWorkspaceId();
  // an information beside the status: nothing is shown while it loads or when it cannot be read
  const q = useQuery({ queryKey: [ws, 'orders', orderId, 'stores', version], queryFn: () => api<OrderStoreRefDto[]>(`/orders/${orderId}/stores`), enabled: !!ws, retry: false });
  return (q.data ?? []).map((s) => (
    <Pill key={`${s.name}-${s.number}`} className="!rounded-[4px]">
      <span title={t('orders.page.storePillTitle', { shop: s.name })} data-testid="order-store">
        {t('orders.page.storePill', { shop: s.name, number: s.number })}
      </span>
    </Pill>
  ));
}
