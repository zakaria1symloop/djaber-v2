// ADM-04 impact line (super admin test 22/12 PLN-005): every limit the server can name has its label in the three
// languages — the list is read in the service that writes it, so a limit added there fails here until it has a label.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IMPACT_LIMIT_FIELD, impactLimitLabelKey } from './impact';

const ROOT = join(__dirname, '../../../../../..');
const service = readFileSync(join(ROOT, 'apps/api/src/modules/admin-core/billing-admin.service.ts'), 'utf8');
const messages = (locale: string): Record<string, string> => JSON.parse(readFileSync(join(ROOT, `packages/shared/src/i18n/messages/admin-core.${locale}.json`), 'utf8'));

/** `export const IMPACT_LIMITS = ['pages', …] as const;` of the service. */
const apiLimits = (): string[] => {
  const list = /export const IMPACT_LIMITS = \[([^\]]+)\] as const;/.exec(service)?.[1] ?? '';
  return [...list.matchAll(/'(\w+)'/g)].map((m) => m[1]!);
};

describe('plan editor — the limits of the impact line', () => {
  it('the service names its limits in one list, and every counter of the impact is in it', () => {
    expect(apiLimits().length).toBeGreaterThanOrEqual(4);
    const counters = [...service.matchAll(/^\s*\['(\w+)', 'max\w+', async \(\) =>/gm)].map((m) => m[1]!);
    expect(counters.sort()).toEqual(apiLimits().sort());
  });

  it('every limit the server names has the label of its field, in French, Arabic and English — never a key', () => {
    expect(Object.keys(IMPACT_LIMIT_FIELD).sort()).toEqual(apiLimits().sort());
    for (const limit of apiLimits()) {
      const key = impactLimitLabelKey(limit);
      expect(key).toBe(`admin.plans.edit.${IMPACT_LIMIT_FIELD[limit as keyof typeof IMPACT_LIMIT_FIELD]}`);
      for (const locale of ['fr', 'ar', 'en']) {
        const label = messages(locale)[key];
        expect(label, `${key} (${locale})`).toBeTruthy();
        expect(label).not.toMatch(/^admin\.|^max[A-Z]/);
      }
    }
  });

  it('the counter of each limit is the field the label names (pages → maxPages, …)', () => {
    for (const [limit, field] of Object.entries(IMPACT_LIMIT_FIELD)) expect(service).toMatch(new RegExp(`\\['${limit}', '${field}', async`));
  });

  it('a name the screen does not know reads as a sentence, never as the name itself', () => {
    expect(impactLimitLabelKey('webhooks')).toBe('admin.plans.edit.limitOther');
    expect(impactLimitLabelKey('toString')).toBe('admin.plans.edit.limitOther');
    expect(impactLimitLabelKey('')).toBe('admin.plans.edit.limitOther');
  });
});
