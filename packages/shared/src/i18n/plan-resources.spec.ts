// PLAN_LIMIT / PLAN_LIMIT_GRANDFATHERED {resource, limit, current} (11 §1, §12) — super admin test 22/12 PLN-005: the
// sentence showed the stored name (« 3/2 products ») to a French and an Arabic reader. Every resource the API refuses on
// (`PLAN_RESOURCES`, apps/api/src/core/errors/plan-limit.ts) has its name in the three languages: `plan.resource.<name>`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ERROR_MESSAGES, formatMessage } from '../errors';

const LOCALES = ['fr', 'ar', 'en'] as const;
const api = readFileSync(join(__dirname, '../../../../apps/api/src/core/errors/plan-limit.ts'), 'utf8');
const RESOURCES = [...(/export const PLAN_RESOURCES = \[([^\]]+)\] as const;/.exec(api)?.[1] ?? '').matchAll(/'(\w+)'/g)].map((m) => m[1]!);
const app = (locale: string): Record<string, string> => JSON.parse(readFileSync(join(__dirname, 'messages', `app.${locale}.json`), 'utf8'));
const label = (resource: string, locale: string) => app(locale)[`plan.resource.${resource}`];

describe('plan limits — the resource is named in the language of the sentence', () => {
  it('the API lists what a plan counts', () => {
    expect(RESOURCES).toEqual(expect.arrayContaining(['products', 'pages', 'agents', 'members']));
  });

  it.each(LOCALES)('%s: every resource has a name', (locale) => {
    for (const r of RESOURCES) expect(label(r, locale), `plan.resource.${r} (${locale})`).toBeTruthy();
  });

  it('French and Arabic do not reuse the stored English name', () => {
    expect([label('products', 'fr'), label('members', 'fr'), label('api_keys', 'fr')]).toEqual(['produits', 'membres', 'clés API']);
    for (const r of ['products', 'pages', 'agents', 'members', 'api_keys']) expect(label(r, 'ar'), r).toMatch(/[\u0600-\u06FF]/);
    for (const r of RESOURCES) for (const locale of LOCALES) expect(label(r, locale), `${r} (${locale})`).not.toMatch(/_/);
  });

  it.each(['PLAN_LIMIT', 'PLAN_LIMIT_GRANDFATHERED'])('%s reads with the use, the limit and the name — « 3/2 produits »', (code) => {
    for (const locale of LOCALES) {
      const template = ERROR_MESSAGES[locale][code]!;
      for (const slot of ['{current}', '{limit}', '{resource}']) expect(template, `${code} (${locale})`).toContain(slot);
      const text = formatMessage(template, { current: 3, limit: 2, resource: label('products', locale)! }, locale);
      expect(text).toContain(`3/2 ${label('products', locale)}`);
      if (locale !== 'en') expect(text).not.toMatch(/products/);
      expect(text).not.toMatch(/[{}]/);
    }
  });
});
