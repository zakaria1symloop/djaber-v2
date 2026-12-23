'use client';
// « Entrer dans la boutique » from a ticket (spec 15 §4 and §5.4, frame BO-05b): THE one place of the « Support » area that
// starts a session inside a shop. It opens the dialog of the back office (`../enter-shop`) with the ticket as `ticketId`
// (the session is logged with it); « Quitter » brings the administrator back to the ticket.
import { useState, type ReactNode } from 'react';
import { usePlatform } from '@/features/admin/platform';
import { EnterShopDialog } from '../enter-shop';

type TicketRef = { id: string; workspace: { id: string; name: string } | null };

export function useEnterShopFromTicket(): { allowed: boolean; enter: (ticket: TicketRef) => void; dialog: ReactNode } {
  const { can } = usePlatform();
  const [ticket, setTicket] = useState<TicketRef | null>(null);
  const shop = ticket?.workspace ?? null;
  return {
    /** the role holds the key that starts a session inside a shop */
    allowed: can('admin.workspaces.impersonate'),
    enter: (t) => (t.workspace ? setTicket(t) : undefined),
    dialog: (
      <EnterShopDialog ws={shop ? { id: shop.id, name: shop.name } : null} open={!!shop} onClose={() => setTicket(null)} ticketId={ticket?.id} returnTo={ticket ? `/backoffice/support/${ticket.id}` : undefined} />
    ),
  };
}
