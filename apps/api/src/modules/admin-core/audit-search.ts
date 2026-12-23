// ADM-09 audit log — what the search box and the « Quand » header mean, as pure rules (unit-tested; the service adds the lookups).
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
/** `sort=at` oldest first, `-at` (default) newest first — the « Quand » header really sorts both ways (tester 30/11 point 58). */
export const auditOrderBy = (sort?: string): Prisma.AuditLogOrderByWithRelationInput[] => (sort === 'at' ? [{ at: 'asc' }, { id: 'asc' }] : [{ at: 'desc' }, { id: 'desc' }]);
