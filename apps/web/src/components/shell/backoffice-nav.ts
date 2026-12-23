// Sidebar of the new back office (`/backoffice/*`, 15-back-office-v3 §2; Figma page « Back office V3 — proposition »,
// frame « BO-01 — Accueil »): nine areas, then « Configuration » pinned at the bottom. Every item is visible to every
// platform role that holds its read key; write controls are hidden per screen with the matching `admin.<area>.write` key.
import { BarChart3, Home, LifeBuoy, type LucideIcon, ScrollText, Settings2, Share2, ShieldCheck, Sparkles, Store, Wallet } from 'lucide-react';
import type { PlatformPermission } from '@djaber/shared';
import type { NavGroup, NavItem } from './nav';

export type BackofficeNavItem = NavItem & { permission: PlatformPermission; icon: LucideIcon };

export const BACKOFFICE_HOME = '/backoffice';

export const BACKOFFICE_NAV: BackofficeNavItem[] = [
  { key: 'nav.bo.home', href: BACKOFFICE_HOME, icon: Home, permission: 'admin.overview.read' },
  { key: 'nav.bo.shops', href: '/backoffice/shops', icon: Store, permission: 'admin.workspaces.read' },
  { key: 'nav.bo.moderation', href: '/backoffice/moderation', icon: ShieldCheck, permission: 'admin.moderation.read', badge: 'moderation' },
  { key: 'nav.bo.support', href: '/backoffice/support', icon: LifeBuoy, permission: 'admin.support.read', badge: 'support' },
  { key: 'nav.bo.payments', href: '/backoffice/payments', icon: Wallet, permission: 'admin.billing.read' },
  { key: 'nav.bo.ai', href: '/backoffice/ai', icon: Sparkles, permission: 'admin.ai.read' },
  { key: 'nav.bo.social', href: '/backoffice/social', icon: Share2, permission: 'admin.workspaces.read' },
  { key: 'nav.bo.reports', href: '/backoffice/reports', icon: BarChart3, permission: 'admin.overview.read' },
  { key: 'nav.bo.journal', href: '/backoffice/journal', icon: ScrollText, permission: 'admin.audit.read' },
];

export const BACKOFFICE_SETTINGS: BackofficeNavItem = { key: 'nav.bo.settings', href: '/backoffice/settings', icon: Settings2, permission: 'admin.settings.read' };
export const BACKOFFICE_BACK: NavItem = { key: 'nav.bo.backToWorkspace', href: '/home', icon: Store };

export const backofficeNavGroups = (can: (key: PlatformPermission) => boolean): NavGroup[] => [{ items: BACKOFFICE_NAV.filter((i) => can(i.permission)) }];

/** « Configuration » for the roles that read it, then « Retour à ma boutique » for a person who has a shop. */
export const backofficeFooter = (can: (key: PlatformPermission) => boolean, hasShop: boolean): NavItem[] => [...(can(BACKOFFICE_SETTINGS.permission) ? [BACKOFFICE_SETTINGS] : []), ...(hasShop ? [BACKOFFICE_BACK] : [])];
