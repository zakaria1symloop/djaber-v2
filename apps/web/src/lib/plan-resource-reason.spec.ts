// A greyed action or a refusal « PLAN_LIMIT {resource, limit, current} » (super admin test 22/12 PLN-005): the resource
// reads in the language of the sentence — « 3/2 produits », never « 3/2 products » in French or Arabic.
import { describe, expect, it } from 'vitest';
import { reasonText, reasonValue } from './actions';
import { makeT } from './format-message';

const fr = makeT('fr', {
  'error.PLAN_LIMIT': 'Limite du plan atteinte ({current}/{limit} {resource}).',
  'error.PLAN_LIMIT_GRANDFATHERED': "Vous dépassez la nouvelle limite ({current}/{limit} {resource}) : ajout impossible, l'existant est conservé.",
  'plan.resource.products': 'produits',
  'plan.resource.api_keys': 'clés API',
});

describe('reason of a plan limit', () => {
  it('names the resource with its label', () => {
    expect(reasonValue(fr, 'resource', 'products')).toBe('produits');
    expect(reasonText(fr, 'PLAN_LIMIT', { resource: 'products', limit: 2, current: 2 })).toBe('Limite du plan atteinte (2/2 produits).');
    expect(reasonText(fr, 'PLAN_LIMIT_GRANDFATHERED', { resource: 'api_keys', limit: 2, current: 3 })).toBe("Vous dépassez la nouvelle limite (3/2 clés API) : ajout impossible, l'existant est conservé.");
  });

  it('keeps a value that has no label, and touches no other parameter', () => {
    expect(reasonValue(fr, 'resource', 'storage')).toBe('storage');
    expect(reasonValue(fr, 'feature', 'products')).toBe('products');
  });
});
