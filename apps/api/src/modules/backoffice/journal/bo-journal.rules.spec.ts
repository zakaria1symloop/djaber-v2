import { auditOrderBy, auditOriginWhere } from '../../admin-core/audit-search';
import { journalEntityOptions } from './bo-journal.rules';

describe('Journal — « Objet » options', () => {
  it('one option per kind of record, named in the reader\'s words and sorted by that name', () => {
    const word = (e: string) => ({ Workspace: 'Boutique', Order: 'Commande', AgentPreset: 'Modèle d\'agent' })[e] ?? e;
    expect(journalEntityOptions(['Workspace', 'Order', 'AgentPreset', 'Order', ' '], word, 'fr')).toEqual([
      { value: 'Workspace', label: 'Boutique' },
      { value: 'Order', label: 'Commande' },
      { value: 'AgentPreset', label: 'Modèle d\'agent' },
    ]);
  });
  it('nothing logged yet: no option', () => {
    expect(journalEntityOptions([], (e) => e, 'fr')).toEqual([]);
  });
});

describe('Journal — « Origine » (spec 15 §5.9)', () => {
  it('« Administrateur dans une boutique » = every line written during a session, whatever its actor type', () => {
    expect(auditOriginWhere('in_shop')).toEqual({ impersonationSessionId: { not: null } });
  });
  it('the team and the shop leave the lines of a session to « dans une boutique »', () => {
    expect(auditOriginWhere('team')).toEqual({ actorType: 'admin', impersonationSessionId: null });
    expect(auditOriginWhere('shop')).toEqual({ actorType: 'user', impersonationSessionId: null });
  });
  it('the AI, the automatic processes (couriers included) and the API keys', () => {
    expect(auditOriginWhere('ai')).toEqual({ actorType: 'ai' });
    expect(auditOriginWhere('system')).toEqual({ actorType: { in: ['system', 'courier'] } });
    expect(auditOriginWhere('api')).toEqual({ actorType: { in: ['api', 'api_key'] } });
  });
});

describe('Journal — sortable headers (BO-07)', () => {
  const newest = [{ at: 'desc' }, { id: 'desc' }];
  it('« Qui » sorts by the person\'s name, both ways, the newest line first among equals', () => {
    expect(auditOrderBy('actor')).toEqual([{ actor: { firstName: 'asc' } }, { actor: { lastName: 'asc' } }, ...newest]);
    expect(auditOrderBy('-actor')).toEqual([{ actor: { firstName: 'desc' } }, { actor: { lastName: 'desc' } }, ...newest]);
  });
  it('« Action » sorts by the action, « Raison » by the reason with the lines without a reason last', () => {
    expect(auditOrderBy('kind')).toEqual([{ action: 'asc' }, ...newest]);
    expect(auditOrderBy('-kind')).toEqual([{ action: 'desc' }, ...newest]);
    expect(auditOrderBy('reason')).toEqual([{ reason: { sort: 'asc', nulls: 'last' } }, ...newest]);
    expect(auditOrderBy('-reason')).toEqual([{ reason: { sort: 'desc', nulls: 'last' } }, ...newest]);
  });
  it('« Quand » and anything unknown keep the old behaviour', () => {
    expect(auditOrderBy()).toEqual(newest);
    expect(auditOrderBy('at')).toEqual([{ at: 'asc' }, { id: 'asc' }]);
    expect(auditOrderBy('nope')).toEqual(newest);
  });
});
