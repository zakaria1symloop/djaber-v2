// 09-code-conventions §2.3 — TenantContext lives in @djaber/db (not in apps/api) so the Prisma tenant
// extension can read it without a package → app dependency; apps/api re-exports it from core/tenancy.
import { AsyncLocalStorage } from 'node:async_hooks';

export type MembershipRole = 'owner' | 'admin' | 'operator';

export type TenantLimits = {
  maxPages: number;
  maxAgents: number;
  maxProducts: number;
  maxConversationsPerMonth: number;
  maxMembers: number;
  monthlyCredits: number;
};

export type TenantInfo = {
  workspaceId: string;
  userId?: string;
  apiKeyId?: string;
  /** the shop / ERP sync is acting (CDC §8.4): history lines carry the connection */
  storeConnectionId?: string;
  role?: MembershipRole;
  readOnly: boolean;
  /** sections the Owner hid from this member (`MEMBER_SECTIONS`): every key of them is refused */
  hiddenSections?: string[];
  platformRole?: string;
  locale: 'fr' | 'ar' | 'en';
  /**
   * `locale` is the WORKSPACE language (account language on account / platform routes). Screen texts use the viewer's
   * language instead: `viewerLocale()` (apps/api core/i18n) = `requestLocale` ?? `userLocale` ?? `locale`.
   */
  /** language of the page being viewed (`?lang` / `Accept-Language`), unset when the request names no supported language */
  requestLocale?: 'fr' | 'ar' | 'en';
  /** account language of the signed-in user (also the job creator's inside a worker job) */
  userLocale?: 'fr' | 'ar' | 'en';
  stockMode: 'simple' | 'advanced';
  suspended: boolean;
  deletionScheduledAt?: Date | null;
  emailVerified?: boolean;
  /** platform routes: D41 — every platform role needs 2FA (`TWO_FA_REQUIRED_FOR_ROLE`) */
  totpEnabled?: boolean;
  /** outside production, a platform user listed in `PLATFORM_2FA_EXEMPT_EMAILS` (testing) skips the D41 2FA check */
  twoFaExempt?: boolean;
  limits: TenantLimits;
  /** J13r-1: `ownerUserId` = the workspace owner, whose per-user rows (notifications, prefs, saved views…) the session shows */
  /**
   * `mode` (specs 15 §4): `read` (default) nothing is changed · `write` the administrator acts as the shop's owner.
   * `policy`: the switches of the platform setting `impersonation` read when the request came in.
   */
  impersonation?: { sessionId: string; adminId: string; ownerUserId?: string; mode?: 'read' | 'write'; policy?: { messageCustomers: boolean; secrets: boolean; members: boolean; exportCustomers: boolean } };
  /** When true the tenant extension lets queries through without a workspace filter (platform/system code only). */
  bypass?: boolean;
};

const als = new AsyncLocalStorage<TenantInfo>();

export const NO_LIMITS: TenantLimits = {
  maxPages: 0,
  maxAgents: 0,
  maxProducts: 0,
  maxConversationsPerMonth: 0,
  maxMembers: 0,
  monthlyCredits: 0,
};

/**
 * Prisma promises are lazy: the query starts when `.then` is called. If a callback returns one without awaiting it,
 * the query would start after the AsyncLocalStorage scope is gone. Awaiting inside the scope keeps the tenant visible.
 */
const settleInside = <T>(fn: () => T): T => {
  const r = fn();
  if (r && typeof (r as { then?: unknown }).then === 'function') return (async () => await r)() as T;
  return r;
};

export const TenantContext = {
  run: <T>(info: TenantInfo, fn: () => T) => als.run(info, () => settleInside(fn)),
  get: (): TenantInfo => {
    const t = als.getStore();
    if (!t) throw new Error('TenantContextMissing');
    return t;
  },
  maybe: () => als.getStore(),
  workspaceId: () => TenantContext.get().workspaceId,
  /** System / platform code that must read across workspaces (schedulers, admin lists, auth before a workspace is known). */
  runSystem: <T>(fn: () => T) =>
    als.run(
      // the viewer's languages survive the switch (admin lists show names in the language they are viewed in)
      { workspaceId: '', readOnly: false, locale: 'fr', stockMode: 'simple', suspended: false, limits: NO_LIMITS, bypass: true, requestLocale: als.getStore()?.requestLocale, userLocale: als.getStore()?.userLocale },
      () => settleInside(fn),
    ),
  /** Runs `fn` scoped to one workspace (worker jobs, admin acting on a target workspace). */
  runAs: <T>(workspaceId: string, fn: () => T, extra: Partial<TenantInfo> = {}) =>
    als.run(
      { workspaceId, readOnly: false, locale: 'fr', stockMode: 'simple', suspended: false, limits: NO_LIMITS, requestLocale: als.getStore()?.requestLocale, userLocale: als.getStore()?.userLocale, ...extra },
      () => settleInside(fn),
    ),
};
