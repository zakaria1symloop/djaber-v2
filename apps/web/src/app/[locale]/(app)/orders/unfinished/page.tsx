'use client';
// /orders/unfinished — ORD-13 « Commandes non finalisées » (PV-DJABER-02 R5, client rows 55 / 88; no Figma frame: the ORD-05 list pieces).
import { Suspense } from 'react';
import { UnfinishedOrders } from '@/features/orders/unfinished/unfinished-orders';

export default function UnfinishedOrdersPage() {
  return (
    <Suspense fallback={null}>
      <UnfinishedOrders />
    </Suspense>
  );
}
