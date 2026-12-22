// 04 §14 « Plan versions » / AT-BIL-08 (super admin test 22/12 PLN-005): at the limit ⇒ PLAN_LIMIT, above it ⇒
// PLAN_LIMIT_GRANDFATHERED, for every resource a plan counts; the sentence names the resource in the reader's language.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ERROR_MESSAGES, formatMessage } from '@djaber/shared';
import { I18nService } from '../i18n/i18n.service';
import { PLAN_RESOURCES, planLimitCode, planLimitError, planResourceKey, withResourceLabel } from './plan-limit';

const SRC = join(__dirname, '../..');
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : n.endsWith('.ts') && !n.endsWith('.spec.ts') ? [join(dir, n)] : []));

describe('plan limits — one refusal for every resource', () => {
  it('at the limit ⇒ PLAN_LIMIT; above it ⇒ PLAN_LIMIT_GRANDFATHERED; unlimited is never « above »', () => {
    expect(planLimitCode(50, 50)).toBe('PLAN_LIMIT');
    expect(planLimitCode(50, 49)).toBe('PLAN_LIMIT'); // an import that needs more slots than are left
    expect(planLimitCode(2, 3)).toBe('PLAN_LIMIT_GRANDFATHERED');
    expect(planLimitCode(0, 1)).toBe('PLAN_LIMIT_GRANDFATHERED');
    expect(planLimitCode(0, 0)).toBe('PLAN_LIMIT');
    expect(planLimitCode(-1, 9000)).toBe('PLAN_LIMIT');
  });

  it.each(PLAN_RESOURCES)('%s: the same answer, with { resource, limit, current } and the status 403', (resource) => {
    const at = planLimitError(resource, 3, 3);
    expect([at.code, at.getStatus(), at.params]).toEqual(['PLAN_LIMIT', 403, { resource, limit: 3, current: 3 }]);
    const over = planLimitError(resource, 2, 3);
    expect([over.code, over.getStatus(), over.params]).toEqual(['PLAN_LIMIT_GRANDFATHERED', 403, { resource, limit: 2, current: 3 }]);
  });

  it('no refusal site writes the code by hand any more: every one goes through planLimitError / planLimitCode, with a known resource', () => {
    const byHand: string[] = [];
    const resources = new Set<string>();
    for (const f of files(join(SRC, 'modules'))) {
      const text = readFileSync(f, 'utf8');
      if (/new AppException\('PLAN_LIMIT(_GRANDFATHERED)?'/.test(text) || /code: 'PLAN_LIMIT(_GRANDFATHERED)?', params/.test(text)) byHand.push(f.slice(SRC.length + 1));
      for (const m of text.matchAll(/planLimitError\('(\w+)'/g)) resources.add(m[1]!);
    }
    expect(byHand).toEqual([]);
    // products (create, variant, import), pages (resume), agents (activation), members (invitation), API keys, webhooks
    expect([...resources].sort()).toEqual([...PLAN_RESOURCES].sort());
  });

  it('the sentence names the resource with its label; the stored name stays for a value that is not a resource', () => {
    const labels: Record<string, string> = { 'plan.resource.products': 'produits', 'plan.resource.api_keys': 'clés API' };
    const label = (k: string) => labels[k];
    expect(withResourceLabel({ resource: 'products', limit: 2, current: 3 }, label)).toEqual({ resource: 'produits', limit: 2, current: 3 });
    expect(withResourceLabel({ resource: 'api_keys', limit: 5, current: 5 }, label).resource).toBe('clés API');
    expect(withResourceLabel({ resource: 'members', limit: 1, current: 1 }, label).resource).toBe('members'); // no label given: unchanged
    expect(withResourceLabel({ resource: 'toString' }, () => 'x').resource).toBe('toString');
    expect(withResourceLabel({ feature: 'webhooks' }, () => 'x')).toEqual({ feature: 'webhooks' });
    expect(PLAN_RESOURCES.map(planResourceKey)).toEqual(PLAN_RESOURCES.map((r) => `plan.resource.${r}`));
    expect(planResourceKey(3)).toBeNull();
    const fr = formatMessage(ERROR_MESSAGES.fr.PLAN_LIMIT_GRANDFATHERED!, withResourceLabel({ resource: 'products', limit: 2, current: 3 }, label), 'fr');
    expect(fr).toContain('3/2 produits');
    expect(fr).not.toContain('products');
  });

  it('the server writes the sentence with the name of the resource in the language asked (messages `plan.resource.*`)', () => {
    const i18n = new I18nService();
    const params = { resource: 'products', limit: 2, current: 3 };
    expect(i18n.t('fr', 'error.PLAN_LIMIT_GRANDFATHERED', params)).toBe("Vous dépassez la nouvelle limite (3/2 produits) : ajout impossible, l'existant est conservé.");
    expect(i18n.t('fr', 'error.PLAN_LIMIT', { resource: 'members', limit: 3, current: 3 })).toBe('Limite du plan atteinte (3/3 membres).');
    expect(i18n.t('ar', 'error.PLAN_LIMIT_GRANDFATHERED', params)).toContain('3/2 منتجات');
    expect(i18n.t('en', 'error.PLAN_LIMIT_GRANDFATHERED', params)).toContain('3/2 products');
    for (const resource of PLAN_RESOURCES) for (const locale of ['fr', 'ar', 'en']) expect(i18n.t(locale, 'error.PLAN_LIMIT', { resource, limit: 1, current: 1 })).not.toMatch(/[{}]|api_keys/);
    // another code with a `resource` of its own is left alone
    expect(i18n.t('fr', 'error.PLAN_FEATURE_REQUIRED', { feature: 'webhooks' })).not.toMatch(/\{resource\}/);
  });
});
