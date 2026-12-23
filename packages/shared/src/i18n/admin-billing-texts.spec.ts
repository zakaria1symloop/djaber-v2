// Super admin test 22/12 (tester point 40 and its family) — the texts an admin reads on Plans, Abonnements & factures and
// Crédits & codes promo carry no error code, no model name and no field name (« (INVOICE_PARTIAL_PAYMENT) »,
// « (CreditPack) », « Plan.version 1 → 2 », « isActive »), and a count of 1 reads in the singular (« 1 espace », never
// « 1 espaces ») in French, Arabic and English.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ERROR_MESSAGES, formatMessage } from '../errors';

const DIR = join(__dirname, 'messages');
const LOCALES = ['fr', 'ar', 'en'] as const;
/** The screens of the billing desk of the platform admin, and the reason field every admin window shares. */
export const BILLING_DESK_PREFIXES = ['admin.plans.', 'admin.subs.', 'admin.credits.', 'admin.common.', 'admin.validation.'];

/** Names a reader may meet that are written in camel case without being code. */
const BRANDS = new Set(['iOS', 'iPhone', 'iPad', 'macOS', 'WhatsApp', 'YouTube', 'PayPal', 'BaridiMob', 'EcoTrack']);

/** The message without its ICU syntax (`{count, plural, one {…}}` keeps the words of its branches, not `plural`). */
const wordsOf = (msg: string) => msg.replace(/\{\s*\w+\s*,\s*(?:plural|select|selectordinal)\s*,/g, '{').replace(/\b(?:zero|one|two|few|many|other)\s*\{/g, '{').replace(/\{\w+\}/g, ' ');

/** What a text should never show: an error code, a model or field name (`AuditLog.reason`, `CreditPack`, `isActive`). */
export function codeLeaks(messages: Record<string, string>, prefixes: readonly string[] = BILLING_DESK_PREFIXES): string[] {
  const out: string[] = [];
  for (const [key, msg] of Object.entries(messages)) {
    if (typeof msg !== 'string' || !prefixes.some((p) => key.startsWith(p))) continue;
    const text = wordsOf(msg);
    const found = [
      ...(text.match(/\b[A-Z][A-Z0-9]+(?:_[A-Z0-9]+)+\b/g) ?? []),
      ...(text.match(/\b[A-Z][A-Za-z]+\.[a-z][A-Za-z]+\b/g) ?? []),
      ...(text.match(/\b(?:[A-Z][a-z0-9]+){2,}\b/g) ?? []),
      ...(text.match(/\b[a-z]+(?:[A-Z][a-z0-9]+)+\b/g) ?? []),
    ].filter((w) => !BRANDS.has(w));
    if (found.length) out.push(`${key}: ${[...new Set(found)].join(', ')}`);
  }
  return out;
}

/** A count written straight before a word, outside any plural block: « {count} abonnés actifs » reads « 1 abonnés actifs ». */
export function bareCounts(messages: Record<string, string>, prefixes: readonly string[] = BILLING_DESK_PREFIXES): string[] {
  const out: string[] = [];
  for (const [key, msg] of Object.entries(messages)) {
    if (typeof msg !== 'string' || !prefixes.some((p) => key.startsWith(p))) continue;
    let outside = msg;
    for (let prev = ''; prev !== outside; ) {
      prev = outside;
      outside = outside.replace(/\{\s*\w+\s*,\s*(?:plural|select|selectordinal)\s*,(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}/g, '');
    }
    if (/\{count\}\s+[\p{L}]/u.test(outside)) out.push(key);
  }
  return out;
}

const catalogue = (locale: string) => JSON.parse(readFileSync(join(DIR, `admin-core.${locale}.json`), 'utf8')) as Record<string, string>;

describe('billing desk texts of the platform admin (super admin test 22/12)', () => {
  it('the detectors find what they are written for, and nothing in a plain sentence', () => {
    expect(
      codeLeaks({
        'admin.subs.a': 'Paiement partiel enregistré : reste {remaining} (INVOICE_PARTIAL_PAYMENT).',
        'admin.plans.b': 'Modifier « {name} » (Plan.version {from} → {to})',
        'admin.credits.c': 'Packs de crédits (CreditPack)',
        'admin.plans.d': 'isActive',
        'admin.subs.e': 'Paiement partiel enregistré, reste {remaining} : facture toujours impayée.',
        'admin.plans.f': '{count, plural, one {# abonné actif} other {# abonnés actifs}} · Google Play · App Store · PDF · CIB',
        'other.g': 'AuditLog.reason',
      }),
    ).toEqual(['admin.subs.a: INVOICE_PARTIAL_PAYMENT', 'admin.plans.b: Plan.version', 'admin.credits.c: CreditPack', 'admin.plans.d: isActive']);
    expect(bareCounts({ 'admin.plans.a': 'Impossible : {count} abonnés actifs.', 'admin.plans.b': '{count, plural, one {# abonné} other {# abonnés}}', 'admin.credits.c': 'Utilisations ({count})', 'admin.credits.d': '{count} / espace' })).toEqual(['admin.plans.a']);
  });

  it.each(LOCALES)('%s: no error code, model name or field name in a text of Plans, Abonnements, Crédits', (locale) => {
    expect(codeLeaks(catalogue(locale))).toEqual([]);
  });

  it.each(LOCALES)('%s: no count written before a word outside a plural block', (locale) => {
    expect(bareCounts(catalogue(locale))).toEqual([]);
  });

  it('« Supprimer » a plan that has subscribers: the count reads in the singular with 1', () => {
    const at = (locale: (typeof LOCALES)[number], count: number) => formatMessage(catalogue(locale)['admin.plans.delete.inUse']!, { count }, locale).split(/[.:]\s/)[1];
    expect(at('fr', 1)).toBe('1 abonné actif');
    expect(at('fr', 3)).toBe('3 abonnés actifs');
    expect(at('en', 1)).toBe('1 active subscriber');
    expect(at('en', 3)).toBe('3 active subscribers');
    expect(at('ar', 1)).toBe('مشترك نشط واحد');
    expect(at('ar', 2)).toBe('مشتركان نشطان');
    expect(at('ar', 5)).toBe('5 مشتركين نشطين');
    expect(at('ar', 12)).toBe('12 مشتركًا نشطًا');
  });

  it('`PLAN_IN_USE`: « 1 espace », « 3 espaces »; « 1 workspace »; the Arabic forms', () => {
    const at = (locale: (typeof LOCALES)[number], count: number) => formatMessage(ERROR_MESSAGES[locale].PLAN_IN_USE!, { count }, locale);
    expect(at('fr', 1)).toBe('Plan utilisé par 1 espace : archivez-le ou migrez ses abonnés.');
    expect(at('fr', 3)).toBe('Plan utilisé par 3 espaces : archivez-le ou migrez ses abonnés.');
    expect(at('en', 1)).toBe('Plan used by 1 workspace: archive it or migrate its subscribers.');
    expect(at('en', 2)).toBe('Plan used by 2 workspaces: archive it or migrate its subscribers.');
    expect(at('ar', 1)).toContain('من مساحة واحدة:');
    expect(at('ar', 2)).toContain('من مساحتين:');
    expect(at('ar', 5)).toContain('من 5 مساحات:');
    expect(at('ar', 11)).toContain('من 11 مساحةً:');
    expect(at('ar', 100)).toContain('من 100 مساحة:');
  });

  it('the cards « expirent cette semaine » / « expirent demain » agree with 1', () => {
    const at = (key: string, locale: (typeof LOCALES)[number], count: number) => formatMessage(catalogue(locale)[key]!, { count }, locale);
    expect(at('admin.credits.kpi.expiring', 'fr', 1)).toBe('1 expire cette semaine');
    expect(at('admin.credits.kpi.expiring', 'fr', 4)).toBe('4 expirent cette semaine');
    expect(at('admin.credits.kpi.expiring', 'en', 1)).toBe('1 expires this week');
    expect(at('admin.credits.kpi.expiring', 'ar', 2)).toBe('رمزان ينتهيان هذا الأسبوع');
    expect(at('admin.subs.kpi.tomorrow', 'fr', 1)).toBe('1 expire demain');
    expect(at('admin.subs.kpi.tomorrow', 'fr', 4)).toBe('4 expirent demain');
    expect(at('admin.subs.kpi.tomorrow', 'en', 1)).toBe('1 expires tomorrow');
    expect(at('admin.subs.kpi.tomorrow', 'ar', 3)).toBe('3 اشتراكات تنتهي غدًا');
  });

  it('a limit lowered in the plan editor: one workspace over the limit reads in the singular', () => {
    const at = (locale: (typeof LOCALES)[number], count: number) => formatMessage(catalogue(locale)['admin.plans.edit.overLimit']!, { limit: 'Pages', count }, locale);
    expect(at('fr', 1)).toBe("« Pages » placerait 1 espace au-dessus de la limite : il garde l'existant mais ne peut plus en ajouter.");
    expect(at('fr', 2)).toBe("« Pages » placerait 2 espaces au-dessus de la limite : ils gardent l'existant mais ne peuvent plus en ajouter.");
    expect(at('en', 1)).toBe('“Pages” would put 1 workspace over the limit: it keeps what it has but cannot add more.');
    expect(at('ar', 2)).toContain('سيضع مساحتين فوق الحد');
  });

  it('the manual payment window says the partial payment in words, with what is left', () => {
    expect(formatMessage(catalogue('fr')['admin.subs.pay.partial']!, { remaining: '950 DA' }, 'fr')).toBe('Paiement partiel enregistré, reste 950 DA : facture toujours impayée.');
    expect(catalogue('fr')['admin.subs.pay.note']).not.toMatch(/[A-Z]{3,}_[A-Z]/);
  });

  it('« Restaurer » a plan says that it comes back hidden (the restore does not put it back on sale)', () => {
    expect(catalogue('fr')['admin.plans.restore.body']).toMatch(/masqué/);
    expect(catalogue('fr')['admin.plans.restore.body']).not.toMatch(/de nouveau proposé/);
    expect(catalogue('en')['admin.plans.restore.body']).toMatch(/hidden/);
    expect(catalogue('ar')['admin.plans.restore.body']).toMatch(/مخفية/);
  });
});
