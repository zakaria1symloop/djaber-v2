'use client';
// ADM-02 status pill (12 §26): SUSPENDU / SUPPRESSION J+30 (Workspace.status, admin action) win over the subscription
// state ESSAI / ACTIF / RELANCE / EXPIRÉ (limites du plan gratuit) / RÉSILIÉ.
import type { AdminWorkspaceRowDto } from '@djaber/shared';
import { useT } from '@/lib/i18n';
import { AdminPill } from '../ui';

/**
 * Recette 11/11 M-31 / Badro: « 2 000 / 2 000 » stayed the same after a pack was bought (only the colour changed) — the
 * figure is the plan of the month (grants included), then the packs « used / bought »: « 2 000 / 2 000 · packs 27 / 5 000 »;
 * an unlimited plan reads « illimité ».
 */
export const creditsText = (c: Pick<AdminWorkspaceRowDto['credits'], 'used' | 'limit' | 'pack' | 'packTotal'>, num: (n: number) => string, t: (key: string, params?: Record<string, string | number>) => string): string => {
  const plan = c.limit < 0 ? `${num(c.used)} / ${t('admin.common.unlimited')}` : `${num(c.used)} / ${num(c.limit)}`;
  if (c.pack <= 0) return plan;
  // retest 11/11 (Badro): the packs count up like the plan — « packs used / bought »
  const total = Math.max(c.pack, c.packTotal ?? c.pack);
  return `${plan} · ${t('admin.ws.credits.packs', { used: num(total - c.pack), count: num(total) })}`;
};

/**
 * What tells two workspaces of the same name apart under the name: the owner's e-mail (an account owns one shop, so name +
 * owner is unique). UX-149 (tester 07/12 point 27, workflow test 22/12 AUD-007): the slug is no longer shown — it is a
 * technical id that keeps the shop's first name (« over-s-shop-614fea9b »). Only a shop without an owner falls back to it.
 */
export const workspaceIdentity = (ws: { slug: string; owner?: { email: string } | null }): string => ws.owner?.email || ws.slug;

export const workspacePill = (ws: Pick<AdminWorkspaceRowDto, 'status' | 'subscriptionStatus'>): { group: string; value: string; key: string } =>
  ws.status !== 'active'
    ? { group: 'Workspace.status', value: ws.status, key: `enum.Workspace.status.${ws.status}` }
    : { group: 'Subscription.status', value: ws.subscriptionStatus, key: `enum.Subscription.status.${ws.subscriptionStatus}` };

/**
 * Columns of the list: « Statut » = the workspace status of every row (ACTIF / SUSPENDU / SUPPRESSION J+30), the value the
 * « Statut » filter uses (tester log 26/10 UX-041); « Abonnement » = the subscription state only (tester report 22/10
 * UX-016 had both in one column).
 */
export function WorkspaceStateCell({ ws }: { ws: Pick<AdminWorkspaceRowDto, 'status'> }) {
  const t = useT();
  return (
    <AdminPill group="Workspace.status" value={ws.status}>
      {t(`enum.Workspace.status.${ws.status}`)}
    </AdminPill>
  );
}

export function WorkspaceSubscriptionCell({ ws }: { ws: Pick<AdminWorkspaceRowDto, 'subscriptionStatus'> }) {
  const t = useT();
  return (
    <AdminPill group="Subscription.status" value={ws.subscriptionStatus}>
      {t(`enum.Subscription.status.${ws.subscriptionStatus}`)}
    </AdminPill>
  );
}

export function WorkspaceStatusPill({ ws }: { ws: Pick<AdminWorkspaceRowDto, 'status' | 'subscriptionStatus'> }) {
  const t = useT();
  const p = workspacePill(ws);
  return (
    <AdminPill group={p.group} value={p.value}>
      {t(p.key)}
    </AdminPill>
  );
}
