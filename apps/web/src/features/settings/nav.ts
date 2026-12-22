// SettingsShell sub-nav (02-next-route-map §2.2), entries filtered by permission.
import type { MerchantPermission } from '@djaber/shared';

export type SettingsNavItem = { key: string; href: string; permission?: MerchantPermission };

export const SETTINGS_NAV: SettingsNavItem[] = [
  { key: 'nav.settings.profile', href: '/settings/profile' },
  { key: 'nav.settings.workspace', href: '/settings/workspace', permission: 'workspace.settings' },
  { key: 'nav.settings.members', href: '/settings/members', permission: 'members.read' },
  { key: 'nav.settings.stockMode', href: '/settings/stock-mode', permission: 'workspace.settings' },
  // owner decision 21/12/2026: « Options de la boutique » — each shop chooses its behaviour (03 §20 SET)
  { key: 'nav.settings.options', href: '/settings/options', permission: 'workspace.settings' },
  { key: 'nav.settings.quickReplies', href: '/settings/quick-replies', permission: 'workspace.settings' },
  { key: 'nav.settings.systemMessages', href: '/settings/system-messages', permission: 'workspace.settings' },
  { key: 'nav.settings.notifications', href: '/settings/notifications', permission: 'notifications.own' },
  { key: 'nav.settings.security', href: '/settings/security' },
  { key: 'nav.settings.integrations', href: '/settings/integrations', permission: 'integrations.manage' },
  { key: 'nav.settings.billing', href: '/settings/billing', permission: 'billing.read' },
  { key: 'nav.settings.credits', href: '/settings/credits', permission: 'billing.read_credits' },
  { key: 'nav.settings.danger', href: '/settings/danger', permission: 'workspace.delete' },
];

/** Entries a member may open. Read-only members keep the pages they can read (controls are disabled there). */
export const visibleSettingsNav = (can: (key: MerchantPermission) => boolean, items: SettingsNavItem[] = SETTINGS_NAV) =>
  items.filter((i) => !i.permission || can(i.permission));
