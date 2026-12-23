import { auditOrderBy, auditSearchWhere } from './audit-search';

describe('audit log search and sort (ADM-09)', () => {
  // tester 15/12 point 56 / workflow test 22/12 AUD-007: « holla » found 1 of the shop's 11 rows
  it('a text that names a shop finds every row of that shop, and the rows that target it', () => {
    const where = auditSearchWhere('holla', { workspaceIds: ['w1', 'w2'], userIds: [] });
    expect(where.OR).toContainEqual({ workspaceId: { in: ['w1', 'w2'] } });
    expect(where.OR).toContainEqual({ entity: 'Workspace', entityId: { in: ['w1', 'w2'] } });
  });
  it('a text that names an account finds the rows whose target is that account', () => {
    expect(auditSearchWhere('amel@', { workspaceIds: [], userIds: ['u1'] }).OR).toContainEqual({ entity: 'User', entityId: { in: ['u1'] } });
  });
  it('keeps what it already read: action, reason, IP prefix, exact id, actor', () => {
    const or = auditSearchWhere('fraude').OR as Record<string, unknown>[];
    expect(or).toContainEqual({ action: { contains: 'fraude', mode: 'insensitive' } });
    expect(or).toContainEqual({ reason: { contains: 'fraude', mode: 'insensitive' } });
    expect(or).toContainEqual({ ip: { startsWith: 'fraude' } });
    expect(or).toContainEqual({ entityId: 'fraude' });
    expect(or.some((c) => 'actor' in c)).toBe(true);
    // nothing named by the text: no empty « in () » clause
    expect(or.some((c) => 'workspaceId' in c)).toBe(false);
  });
  // tester 30/11 point 58: the header changed the address and never the order
  it('« Quand » sorts both ways, newest first by default', () => {
    expect(auditOrderBy()).toEqual([{ at: 'desc' }, { id: 'desc' }]);
    expect(auditOrderBy('-at')).toEqual([{ at: 'desc' }, { id: 'desc' }]);
    expect(auditOrderBy('at')).toEqual([{ at: 'asc' }, { id: 'asc' }]);
    expect(auditOrderBy('action')).toEqual([{ at: 'desc' }, { id: 'desc' }]);
  });
});
