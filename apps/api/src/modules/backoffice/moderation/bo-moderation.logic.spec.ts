// New back office — area « moderation » (15 §5.3): the pure rules of the lists (who decided, filters, orders).
import { blacklistOrder, reportOrder } from '../../admin-ops/safety/admin-safety.service';
import {
  aiVerdictWhere,
  appealOrder,
  decisionOrder,
  deciderOf,
  deciderWhere,
  DECIDED_STATUSES,
  likePattern,
  OUTCOME_STATUSES,
  outcomeOf,
  planWhere,
  productOrder,
  refuserOf,
  refuserWhere,
  ruleOrder,
  SHOP_ORDER_SQL,
  shopOrderSql,
  shopProposal,
} from './bo-moderation.logic';

const ai = (decided: 'approved' | 'rejected' | null) => [{ code: 'protected_brand', message: 'Nike' }, { code: 'ai_review', verdict: decided === 'rejected' ? 'forbidden' : 'ok', decided }];

describe('who took a decision', () => {
  it('a member of the team who decided is a person, whatever the AI had answered', () => {
    expect(deciderOf({ reviewerId: 'u1', aiFlags: ai('approved') })).toBe('person');
  });
  it('nobody decided and the AI left its decision: the AI', () => {
    expect(deciderOf({ reviewerId: null, aiFlags: ai('approved') })).toBe('ai');
    expect(deciderOf({ reviewerId: null, aiFlags: ai('rejected') })).toBe('ai');
  });
  it('an opinion of the AI without a decision, or no opinion at all: the local rules', () => {
    expect(deciderOf({ reviewerId: null, aiFlags: ai(null) })).toBe('rules');
    expect(deciderOf({ reviewerId: null, aiFlags: [] })).toBe('rules');
    expect(deciderOf({ reviewerId: null, aiFlags: null })).toBe('rules');
  });
  it('a refusal of the AI cancelled on appeal is a decision of a person', () => {
    expect(deciderOf({ reviewerId: null, aiFlags: ai('rejected'), appealDecision: 'overturned' })).toBe('person');
    expect(deciderOf({ reviewerId: null, aiFlags: ai('rejected'), appealDecision: 'upheld' })).toBe('ai');
  });
  it('the first refusal of a contested item keeps its author', () => {
    expect(refuserOf({ reviewerId: 'u1', aiFlags: ai('rejected') })).toBe('person');
    expect(refuserOf({ reviewerId: null, aiFlags: ai('rejected') })).toBe('ai');
    expect(refuserOf({ reviewerId: null, aiFlags: ai('approved') })).toBe('rules');
    expect(refuserOf({ reviewerId: null, aiFlags: [] })).toBe('rules');
  });
  it('the three filters split the decided items: a person, the AI alone, the rules', () => {
    const person = JSON.stringify(deciderWhere('person'));
    const byAi = JSON.stringify(deciderWhere('ai'));
    const rules = JSON.stringify(deciderWhere('rules'));
    expect(person).toContain('"reviewerId":{"not":null}');
    expect(person).toContain('overturned');
    expect(byAi).toContain('"reviewerId":null');
    expect(byAi).toContain('"decided":"approved"');
    expect(byAi).toContain('"decided":"rejected"');
    expect(rules).toContain('"reviewerId":null');
    expect(deciderWhere('rules')).toEqual({ AND: [{ reviewerId: null }, { NOT: expect.anything() }, { NOT: expect.anything() }] });
    expect(JSON.stringify(refuserWhere('ai'))).toContain('"decided":"rejected"');
    expect(JSON.stringify(refuserWhere('ai'))).not.toContain('"decided":"approved"');
    expect(refuserWhere('person')).toEqual({ reviewerId: { not: null } });
  });
});

describe('outcomes', () => {
  it('every decided status has one outcome, and the outcomes cover the decided statuses', () => {
    expect(outcomeOf('approved')).toBe('approved');
    expect(outcomeOf('auto_approved')).toBe('approved');
    expect(outcomeOf('changes_requested')).toBe('changes_requested');
    for (const s of ['rejected', 'appealed', 'appeal_rejected']) expect(outcomeOf(s)).toBe('refused');
    expect(Object.values(OUTCOME_STATUSES).flat().sort()).toEqual([...DECIDED_STATUSES].sort());
    for (const [outcome, statuses] of Object.entries(OUTCOME_STATUSES)) for (const s of statuses) expect(outcomeOf(s)).toBe(outcome);
  });
});

describe('filters', () => {
  it('« Avis de l’IA »: a verdict reads the opinion entry, `none` keeps the items the AI did not read', () => {
    expect(aiVerdictWhere(['doubt'])).toEqual({ OR: [{ aiFlags: { array_contains: [{ code: 'ai_review', verdict: 'doubt' }] } }] });
    expect(aiVerdictWhere(['none'])).toEqual({ OR: [{ NOT: { aiFlags: { array_contains: [{ code: 'ai_review' }] } } }] });
    expect(aiVerdictWhere(['ok', 'none']).OR).toHaveLength(2);
  });
  it('« Plan »: the free plan also keeps the shops without a current subscription', () => {
    expect(planWhere(['pro']).OR).toHaveLength(1);
    expect(planWhere(['pro', 'free']).OR).toHaveLength(2);
    expect(JSON.stringify(planWhere(['free']))).toContain('"none"');
  });
  it('a search keeps % and _ as letters', () => {
    expect(likePattern('50%_a')).toBe('%50\\%\\_a%');
    expect(likePattern('nike')).toBe('%nike%');
  });
});

describe('orders', () => {
  it('waiting items: urgency = urgent first then the earliest deadline; every order ends on the id', () => {
    expect(productOrder('urgency')).toEqual([{ priority: 'desc' }, { slaDueAt: 'asc' }, { submittedAt: 'asc' }, { id: 'asc' }]);
    expect(productOrder('-urgency')[0]).toEqual({ priority: 'asc' });
    expect(productOrder('-price')).toEqual([{ product: { price: 'desc' } }, { id: 'asc' }]);
    expect(productOrder('workspace')[0]).toEqual({ workspace: { name: 'asc' } });
    expect(productOrder('-aiScore')[0]).toEqual({ aiScore: { sort: 'desc', nulls: 'last' } });
    expect(productOrder('name')[0]).toEqual({ product: { name: 'asc' } });
    for (const s of ['urgency', 'submittedAt', '-name', 'workspace', 'price', 'aiScore']) expect(Object.keys(productOrder(s).at(-1)!)).toEqual(['id']);
  });
  it('decisions, appeals and rules', () => {
    expect(decisionOrder('-decidedAt')).toEqual([{ decidedAt: 'desc' }, { id: 'desc' }]);
    expect(decisionOrder('workspace')[0]).toEqual({ workspace: { name: 'asc' } });
    expect(appealOrder('deadlineAt')).toEqual([{ deadlineAt: 'asc' }, { id: 'asc' }]);
    expect(appealOrder('-submittedAt')).toEqual([{ submittedAt: 'desc' }, { id: 'desc' }]);
    expect(appealOrder('name')[0]).toEqual({ item: { product: { name: 'asc' } } });
    expect(ruleOrder('value')).toEqual([{ value: 'asc' }, { id: 'asc' }]);
    expect(ruleOrder('-locale')[0]).toEqual({ locale: { sort: 'desc', nulls: 'last' } });
    expect(ruleOrder('-isActive')[0]).toEqual({ isActive: 'desc' });
  });
  it('shops: the ORDER BY is one of the fixed expressions, never the text of the request', () => {
    expect(shopOrderSql('-refused30d')).toBe('s."refused30d" DESC, lower(s."name") ASC, s."id" ASC');
    expect(shopOrderSql('name')).toBe('lower(s."name") ASC, lower(s."name") ASC, s."id" ASC');
    expect(shopOrderSql('trustLevel')).toContain(`WHEN 'watch' THEN 0`);
    const injected = shopOrderSql('-1; DROP TABLE "Workspace"');
    expect(injected.startsWith(SHOP_ORDER_SQL.refused30d)).toBe(true);
    expect(injected).not.toContain('DROP');
  });
  it('reports and blocked numbers keep the order of the old admin without `sort`', () => {
    expect(reportOrder(undefined)).toEqual([{ severity: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }]);
    expect(reportOrder('-createdAt')).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
    expect(reportOrder('-severity')[0]).toEqual({ severity: 'desc' });
    expect(reportOrder('reason')[0]).toEqual({ reason: 'asc' });
    expect(blacklistOrder(undefined)).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
    expect(blacklistOrder('phone')).toEqual([{ phone: 'asc' }, { id: 'asc' }]);
    expect(blacklistOrder('-workspaceCount')[0]).toEqual({ workspaceCount: 'desc' });
    expect(blacklistOrder('createdAt')).toEqual([{ createdAt: 'asc' }, { id: 'asc' }]);
  });
});

describe('suspension proposal', () => {
  it('proposed at the threshold of counterfeit refusals, never for a shop already suspended', () => {
    expect(shopProposal({ counterfeit90d: 5, status: 'active' }, 5)).toBe('suspend');
    expect(shopProposal({ counterfeit90d: 4, status: 'active' }, 5)).toBeNull();
    expect(shopProposal({ counterfeit90d: 9, status: 'suspended' }, 5)).toBeNull();
  });
});
