// ADM-09 audit log — what the search box and the « Quand » header mean, as pure rules (unit-tested; the service adds the lookups).
import type { AuditOrigin } from '@djaber/shared';
import type { Prisma } from '@djaber/db';

/** What the search text names outside the audit row itself: the shops and the accounts whose name / e-mail holds it. */
export type AuditSearchTargets = { workspaceIds: string[]; userIds: string[] };
export const NO_TARGETS: AuditSearchTargets = { workspaceIds: [], userIds: [] };
/** The search reads at most this many shops / accounts named by the text (a wider text is narrowed by the other words). */
export const AUDIT_SEARCH_TARGETS = 200;
/**
 * « Acteur, cible, raison, IP… » (12 §26 Audit log). Tester 15/12 point 56 / workflow test 22/12 AUD-007: the box promised
 * the target and the search read the action, the reason, the IP, the exact id and the actor only — a shop's name found none
 * of its rows. The text now also finds the rows OF a shop named by it (every action on that shop: `workspaceId`) and the rows
 * whose target is an account named by it (`User` rows by e-mail or name).
 */
export const auditSearchWhere = (s: string, found: AuditSearchTargets = NO_TARGETS): Prisma.AuditLogWhereInput => ({
  OR: [
    { action: { contains: s, mode: 'insensitive' } }, { reason: { contains: s, mode: 'insensitive' } }, { ip: { startsWith: s } }, { entityId: s }, { actor: { OR: [{ firstName: { contains: s, mode: 'insensitive' } }, { lastName: { contains: s, mode: 'insensitive' } }, { email: { contains: s, mode: 'insensitive' } }] } },
    ...(found.workspaceIds.length ? [{ workspaceId: { in: found.workspaceIds } }, { entity: 'Workspace', entityId: { in: found.workspaceIds } }] : []),
    ...(found.userIds.length ? [{ entity: 'User', entityId: { in: found.userIds } }] : []),
  ],
});
/**
 * `sort=at` oldest first, `-at` (default) newest first — the « Quand » header really sorts both ways (tester 30/11 point 58).
 * Back office V3 (BO-07, headers marked ↕): `actor` (the person's first then last name), `kind` (the action slug),
 * `reason` (lines without a reason last) — ties by the newest line. Anything else (`action` included) = `-at`.
 */
export const auditOrderBy = (sort?: string): Prisma.AuditLogOrderByWithRelationInput[] => {
  const dir = sort?.startsWith('-') ? ('desc' as const) : ('asc' as const);
  const newest: Prisma.AuditLogOrderByWithRelationInput[] = [{ at: 'desc' }, { id: 'desc' }];
  switch (sort?.replace(/^-/, '')) {
    case 'at':
      return dir === 'asc' ? [{ at: 'asc' }, { id: 'asc' }] : newest;
    case 'actor':
      return [{ actor: { firstName: dir } }, { actor: { lastName: dir } }, ...newest];
    case 'kind':
      return [{ action: dir }, ...newest];
    case 'reason':
      return [{ reason: { sort: dir, nulls: 'last' } }, ...newest];
    default:
      return newest;
  }
};
/**
 * Back office V3 (spec 15 §5.9, BO-07 « Origine »): the rows one origin names. A line written during a session of an
 * administrator inside a shop carries `impersonationSessionId` whatever its actor type (spec 15 §4), so `team` and `shop`
 * leave those lines to `in_shop`.
 */
export const auditOriginWhere = (origin: AuditOrigin): Prisma.AuditLogWhereInput => {
  switch (origin) {
    case 'in_shop':
      return { impersonationSessionId: { not: null } };
    case 'team':
      return { actorType: 'admin', impersonationSessionId: null };
    case 'shop':
      return { actorType: 'user', impersonationSessionId: null };
    case 'ai':
      return { actorType: 'ai' };
    case 'api':
      return { actorType: { in: ['api', 'api_key'] } };
    case 'system':
      return { actorType: { in: ['system', 'courier'] } };
  }
};
