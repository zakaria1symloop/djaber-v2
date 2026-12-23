'use client';
// « Ouvrir la boutique » / « Entrer dans la boutique » (spec 15 §4, frame BO-02j): THE one place of the « Boutiques » area
// that starts a session inside a shop. Every screen (row menu, header button, summary tab) goes through `useEnterShop`,
// which opens the dialog of the back office (`../enter-shop`): act in the shop or only look, with a reason. « Quitter »
// brings the administrator back to the record of the shop.
import type { AdminWorkspaceRowDto } from '@djaber/shared';
import { useState, type ReactNode } from 'react';
import { usePlatform } from '@/features/admin/platform';
import { EnterShopDialog } from '../enter-shop';

type ShopRef = Pick<AdminWorkspaceRowDto, 'id' | 'name'>;

export function useEnterShop(): { allowed: boolean; enter: (shop: ShopRef) => void; dialog: ReactNode } {
  const { can } = usePlatform();
  const [shop, setShop] = useState<ShopRef | null>(null);
  return {
    /** the role holds the key that starts a session inside a shop */
    allowed: can('admin.workspaces.impersonate'),
    enter: setShop,
    dialog: <EnterShopDialog ws={shop} open={!!shop} onClose={() => setShop(null)} returnTo={shop ? `/backoffice/shops/${shop.id}` : undefined} />,
  };
}
