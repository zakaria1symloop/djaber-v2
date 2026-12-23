// Every notification type renders without a raw `{placeholder}` given the parameters its producers send
// (NOTIFICATION_PARAMS). Table-driven from the enum and the catalogue: a new type or a new template placeholder is
// covered — and fails here — without touching this file.
import { getMessages, NotificationTypeValues, type AppLocale } from '@djaber/shared';
import type { NotificationType } from '@djaber/db';
import { mergeGroupIds } from './notification.producer';
import { jobPath, jobRefs, missingNotificationParams, moneyParam, NOTIFICATION_PARAMS, NOTIFICATION_VARIANTS, notificationDeepLink, notificationGroup, notificationSlug, parcelPath, renderNotification } from './notification.catalog';

const LOCALES: AppLocale[] = ['fr', 'ar', 'en'];
const sample = (keys: readonly string[]) => Object.fromEntries(keys.map((k) => [k, ['stock', 'min', 'minutes', 'failures', 'used', 'limit', 'count', 'credits', 'imported', 'skipped', 'total', 'amount'].includes(k) ? 7 : `<${k}>`]));
const cases = NotificationTypeValues.flatMap((type) => LOCALES.map((locale) => [type, locale] as [NotificationType, AppLocale]));

describe('notification catalogue', () => {
  it('declares the text parameters of every enum value', () => {
    expect(Object.keys(NOTIFICATION_PARAMS).sort()).toEqual([...NotificationTypeValues].sort());
  });

  it.each(cases)('%s (%s) renders with its declared parameters, no placeholder left', (type, locale) => {
    const missing: string[] = [];
    const data = sample(NOTIFICATION_PARAMS[type]);
    expect(missingNotificationParams(type, data)).toEqual([]);
    const { title, body } = renderNotification(type, data, locale, (_t, p) => missing.push(p));
    expect(missing).toEqual([]); // every placeholder of the templates is a declared parameter
    expect(`${title}\n${body}`).not.toMatch(/[{}]/);
    expect(title.length).toBeGreaterThan(0);
    // each declared parameter is really used by a text of the type (no dead parameter) — in at least one locale
    if (locale === 'fr') {
      const templates = Object.entries(getMessages('fr'))
        .filter(([k]) => k.startsWith(`notification.${notificationSlug(type)}.`))
        .map(([, v]) => v)
        .join('\n');
      const variantParams = new Set((NOTIFICATION_VARIANTS[type] ?? []).flatMap((v) => v.params));
      for (const key of NOTIFICATION_PARAMS[type]) if (!variantParams.has(key) && templates) expect(templates).toContain(`{${key}`);
    }
  });

  it.each(Object.entries(NOTIFICATION_VARIANTS).flatMap(([type, variants]) => variants!.flatMap((v) => LOCALES.map((locale) => [type as NotificationType, v.suffix, locale] as const))))('variant %s.%s (%s) renders without a placeholder', (type, suffix, locale) => {
    const variant = NOTIFICATION_VARIANTS[type]!.find((v) => v.suffix === suffix)!;
    const data = { ...sample([...NOTIFICATION_PARAMS[type], ...variant.params]), kind: 'import', ...(variant.example ?? {}) };
    expect(variant.when(data)).toBe(true);
    const missing: string[] = [];
    const { title, body } = renderNotification(type, data, locale, (_t, p) => missing.push(p));
    expect(missing).toEqual([]);
    expect(`${title}\n${body}`).not.toMatch(/[{}]/);
    expect(title).toBe(renderNotification(type, data, locale).title);
    expect(title).not.toBe(renderNotification(type, sample(NOTIFICATION_PARAMS[type]), locale).title); // the variant text, not the generic one
  });

  it('BIL-039: an amount is written like every amount of the application — « 1 900 DA », never « 1900 DA » — in the three languages', () => {
    const NB = '\u00a0';
    const unpaid = { invoiceId: 'i', number: 'F-2026-00012', amount: 1900, stage: 'd0' };
    expect(renderNotification('invoice_unpaid', unpaid, 'fr').title).toBe(`Facture F-2026-00012 impayée — 1${NB}900 DA`);
    expect(renderNotification('invoice_unpaid', unpaid, 'en').title).toBe(`Invoice F-2026-00012 unpaid — 1${NB}900 DA`);
    expect(renderNotification('invoice_unpaid', unpaid, 'ar').title).toContain(`— 1${NB}900 DA`);
    expect(renderNotification('invoice_unpaid', { ...unpaid, amount: 49000 }, 'fr').title).toContain(`— 49${NB}000 DA`);
    expect(renderNotification('invoice_unpaid', { ...unpaid, amount: 1250000 }, 'fr').title).toContain(`— 1${NB}250${NB}000 DA`);
    expect(renderNotification('invoice_unpaid', { ...unpaid, amount: 900 }, 'fr').title).toContain('— 900 DA');
    // the family: a number before « دج », and an amount in a sentence that does not write the unit
    const next = { kind: 'priceMonthly', plan: 'Starter', date: '31/01/2027' };
    expect(renderNotification('subscription_trial_extended', { ...next, amount: 19000 }, 'ar').title).toContain(`19${NB}000 دج`);
    expect(renderNotification('subscription_trial_extended', { ...next, amount: 19000 }, 'fr').title).toBe(`Votre prochain paiement change : 19${NB}000 DA le 31/01/2027`);
    const order = { number: 'CMD-1027', agent: 'Lina', client: 'Amine', channel: 'Page' };
    expect(renderNotification('order_ai_created', { ...order, total: 12500 }, 'fr').title).toBe(`Nouvelle commande #CMD-1027 · 12${NB}500${NB}DA`);
    // a text its producer already formatted is kept as written (never « 12 500 DA DA »)
    expect(renderNotification('order_ai_created', { ...order, total: `12${NB}500${NB}DA` }, 'fr').title).toBe(`Nouvelle commande #CMD-1027 · 12${NB}500${NB}DA`);
    expect(renderNotification('subscription_trial_extended', { ...next, amount: `19${NB}000` }, 'fr').title).toBe(`Votre prochain paiement change : 19${NB}000 DA le 31/01/2027`);
    // the rule itself: only numbers, only amounts
    expect(moneyParam('amount', 1900, ' DA')).toBe(`1${NB}900`);
    expect(moneyParam('amount', 1900, `${NB}DA le 31/01`)).toBe(`1${NB}900`);
    expect(moneyParam('surplus', 1900, ' à rembourser')).toBe(`1${NB}900${NB}DA`);
    expect(moneyParam('count', 1900, ' commandes')).toBeNull();
    expect(moneyParam('count', 1900, ' DATES')).toBeNull();
    expect(moneyParam('amount', '1900', ' DA')).toBeNull();
  });

  it('BIL-039: no notification text writes a bare number of four digits or more before « DA » / « دج » when its amount is a number', () => {
    // every template of the catalogue, with every placeholder that precedes the unit fed a raw number
    for (const locale of LOCALES) {
      const entries = Object.entries(getMessages(locale)).filter(([k, v]) => k.startsWith('notification.') && /\{(\w+)\}\s*(?:DA|دج)/.test(v));
      expect(entries.length).toBeGreaterThan(0);
      for (const [key, template] of entries) {
        const names = [...template.matchAll(/\{(\w+)\}\s*(?:DA|دج)/g)].map((m) => m[1]!);
        const type = NotificationTypeValues.find((t) => key.startsWith(`notification.${notificationSlug(t)}.`));
        expect(type).toBeDefined();
        const variant = (NOTIFICATION_VARIANTS[type!] ?? []).find((v) => key.startsWith(`notification.${notificationSlug(type!)}.${v.suffix}.`));
        const data = { ...sample([...NOTIFICATION_PARAMS[type!], ...(variant?.params ?? [])]), ...(variant?.example ?? {}), ...Object.fromEntries(names.map((n) => [n, 1234567])) };
        const { title, body } = renderNotification(type!, data, locale);
        expect(`${key}: ${title} ${body}`).not.toMatch(/\d{4,}\s*(?:DA|دج)/);
        expect(`${title} ${body}`).toContain('1\u00a0234\u00a0567');
      }
    }
  });

  it('journey J05r-4: an order import says « commandes importées », a product import « produits importés »', () => {
    const counts = { kind: 'import', label: 'x', imported: 1, skipped: 1 };
    expect(renderNotification('job_finished', { ...counts, name: 'order-import-commit' }, 'fr').title).toBe('Import terminé · commandes importées : 1 · lignes ignorées : 1');
    expect(renderNotification('job_finished', { ...counts, name: 'product-import-commit' }, 'fr').title).toContain('produits importés');
  });

  it('a parameter missing at runtime renders as an empty string and is reported with the type — never `{name}`', () => {
    const missing: [string, string][] = [];
    const out = renderNotification('stock_low', { stock: 3 }, 'fr', (t, p) => missing.push([t, p]));
    expect(out.title).toBe('Stock faible : (stock 3)');
    expect(out.body).toBe('Seuil : . Une seule alerte par jour et par produit.');
    expect(missing).toEqual([['stock_low', 'product'], ['stock_low', 'min']]);
    expect(missingNotificationParams('stock_low', { stock: 3 })).toEqual(['product', 'min']);
    // the default reporter only logs: nothing throws
    expect(() => renderNotification('stock_out', {}, 'fr')).not.toThrow();
  });

  it('what the producers send renders the expected texts', () => {
    expect(renderNotification('stock_low', { product: 'Robe kabyle · M', stock: 2, min: 5 }, 'fr')).toEqual({ title: 'Stock faible : Robe kabyle · M (stock 2)', body: 'Seuil : 5. Une seule alerte par jour et par produit.' });
    expect(renderNotification('stock_out', { product: 'Robe kabyle' }, 'fr').title).toBe('Rupture : Robe kabyle');
    // rows stored before the parameters were named like the placeholders still read correctly
    expect(renderNotification('stock_low', { name: 'Théière', stock: 1, minStock: 4 }, 'fr').title).toBe('Stock faible : Théière (stock 1)');
    expect(renderNotification('job_finished', { name: 'export', kind: 'export' }, 'fr').title).toBe('Tâche terminée : Export');
    // journeys 16/11 J06-10c: an export names what it holds (needs `notification.value.exportKind.*`, i18n j06 patch)
    expect(renderNotification('job_finished', { label: 'export', name: 'export', kind: 'export', exportKind: 'cash', format: 'xlsx' }, 'fr').title).toBe('Tâche terminée : Export de la caisse (XLSX)');
    expect(renderNotification('job_finished', { label: 'product-import-commit', kind: 'import', imported: 12, skipped: 3 }, 'fr')).toEqual({
      title: 'Import terminé · produits importés : 12 · lignes ignorées : 3',
      body: 'Téléchargez le rapport d\'erreurs pour corriger les lignes ignorées (3).',
    });
    // row 23 (client list 29/11): one product and its 3 variants are not 4 products
    expect(renderNotification('job_finished', { label: 'product-import-commit', kind: 'import', imported: 1, variants: 3, skipped: 0 }, 'fr').title).toBe('Import terminé · 1 produit et 3 variantes importés · lignes ignorées : 0');
    expect(renderNotification('job_finished', { label: 'product-import-commit', kind: 'import', imported: 32, variants: 1, skipped: 2 }, 'en').title).toBe('Import finished · 32 products and 1 variant imported · rows skipped: 2');
    // UX-140 (03/12): no skipped row ⇒ no « download the error report » line (the end screen of that import has no report either)
    expect(renderNotification('job_finished', { label: 'product-import-commit', kind: 'import', imported: 1, variants: 3, skipped: 0 }, 'en').body).toBe('');
    expect(renderNotification('job_finished', { label: 'product-import-commit', kind: 'import', imported: 4, skipped: 0 }, 'ar').body).toBe('');
    expect(renderNotification('job_finished', { label: 'x', name: 'order-import-commit', kind: 'import', imported: 1, skipped: 0 }, 'fr').body).toBe('');
    expect(renderNotification('job_finished', { label: 'x', name: 'order-import-commit', kind: 'import', imported: 1, skipped: 3 }, 'en').body).toBe('Download the error report to fix the skipped rows (3).');
    // member roles are shown with their label
    expect(renderNotification('member_role_changed', { role: 'admin' }, 'fr').title).toBe(`Votre rôle est maintenant ${getMessages('fr')['enum.Membership.role.admin']}`);
    expect(renderNotification('member_joined', { name: 'Amine Benali', role: 'operator' }, 'en').title).toContain(getMessages('en')['enum.Membership.role.operator']);
  });

  it('UX-059: codes carried by the parameters are shown in words, in every locale', () => {
    for (const locale of LOCALES) {
      const m = getMessages(locale);
      expect(renderNotification('conversation_handoff', { client: 'Ilyes', reason: 'customer_request' }, locale).body).toContain(m['inbox.handoff.reason.human_request']);
      expect(renderNotification('conversation_handoff', { client: 'Ilyes', reason: 'unclear_streak' }, locale).body).toContain(m['inbox.handoff.reason.unclear']);
      const texts = [
        renderNotification('conversation_handoff', { client: 'Ilyes', reason: 'customer_request' }, locale),
        renderNotification('conversation_handoff', { client: 'Ilyes', reason: 'some_new_reason' }, locale),
        renderNotification('order_status_changed', { number: 'CMD-1003', from: 'new', to: 'cancelled' }, locale),
        renderNotification('agent_insight', { agent: 'Nadia', type: 'unknown_topic' }, locale),
        renderNotification('customer_auto_blocked', { client: 'Ilyes', rule: 'autoBlockAfterUncollected' }, locale),
        renderNotification('moderation_appeal_result', { name: 'Robe', decision: 'upheld' }, locale),
        renderNotification('report_resolved', { decision: 'block_confirmed' }, locale),
        renderNotification('job_finished', { name: 'product-labels', kind: 'labels' }, locale),
        renderNotification('job_failed', { name: 'faq-extract', kind: 'faq_extraction' }, locale),
      ];
      for (const r of texts) expect(`${r.title} ${r.body}`).not.toMatch(/customer_request|some_new_reason|unknown_topic|autoBlockAfterUncollected|upheld|block_confirmed|product-labels|faq-extract|\bnew\b|cancelled/);
    }
    expect(renderNotification('order_status_changed', { number: 'CMD-1003', from: 'new', to: 'cancelled' }, 'fr').title).toBe('Commande #CMD-1003 : Nouvelle → Annulée');
  });

  it('every type has a family and a deep link', () => {
    for (const type of NotificationTypeValues) {
      expect(notificationGroup(type)).toBeTruthy();
      const link = notificationDeepLink(type, {});
      expect(link.web.startsWith('/')).toBe(true);
      expect(link.mobile).toBe(`djaber://${link.web.slice(1)}`);
    }
  });

  it('job links open the screen that reads `?job=` (orders vs products import by job name; page / agent from the payload)', () => {
    expect(jobPath({ jobId: 'j1', kind: 'import', name: 'order-import-commit' })).toBe('/orders/import?job=j1');
    expect(jobPath({ jobId: 'j1', kind: 'import', name: 'product-import-preview' })).toBe('/products/import?job=j1');
    expect(jobPath({ jobId: 'j1', kind: 'bulk_send' })).toBe('/delivery?job=j1');
    expect(jobPath({ jobId: 'j1', kind: 'labels' })).toBe('/delivery?job=j1');
    expect(jobPath({ jobId: 'j1', kind: 'analysis', channelId: 'c1' })).toBe('/channels/c1/analysis');
    expect(jobPath({ jobId: 'j1', kind: 'analysis' })).toBe('/channels');
    expect(jobPath({ jobId: 'j1', kind: 'faq_extraction', agentId: 'a1' })).toBe('/agents/a1/configuration');
    expect(jobPath({ jobId: 'j1', kind: 'report_export' })).toBe('/reports?job=j1');
    // full-test ROLES-04: an export opens its own list (the operator may not open /reports)
    expect(jobPath({ jobId: 'j1', kind: 'export', ...jobRefs({ kind: 'movements', filters: {} }) })).toBe('/movements?job=j1');
    expect(jobPath({ jobId: 'j1', kind: 'export', ...jobRefs({ kind: 'shipments' }) })).toBe('/delivery?job=j1');
    expect(jobPath({ jobId: 'j1', kind: 'export', ...jobRefs({ kind: 'report' }) })).toBe('/reports?job=j1');
    expect(jobRefs({ name: 'history-sync', channelId: 'c1', days: 30, agentId: '' })).toEqual({ name: 'history-sync', channelId: 'c1' });
    expect(jobRefs(null)).toEqual({});
    expect(notificationDeepLink('job_failed', { jobId: 'j1', kind: 'import', name: 'order-import-commit' }).web).toBe('/orders/import?job=j1');
  });

  it('a failed parcel opens the delivery list filtered on its order (`ids`) with its tracking panel', () => {
    expect(parcelPath({ orderId: 'o1', shipmentId: 's1' })).toBe('/delivery?tab=all&ids=o1&sheet=s1');
    expect(parcelPath({ orderId: 'o1' })).toBe('/delivery?tab=all&ids=o1');
    expect(notificationDeepLink('shipment_failed', { orderId: 'o1', shipmentId: 's1' }).web).toBe('/delivery?tab=all&ids=o1&sheet=s1');
  });
});

describe("journey 16/11 J05-15 — grouped « Produits validés aujourd'hui »", () => {
  it('the product ids of the day add up, without duplicates (running an event twice adds nothing)', () => {
    expect(mergeGroupIds(['a'], ['b'])).toEqual(['a', 'b']);
    expect(mergeGroupIds(['a', 'b'], ['b'])).toEqual(['a', 'b']);
    expect(mergeGroupIds(undefined, ['c', 3])).toEqual(['c']);
  });
});

describe('journeys 18/11 J10r-6 / J11r-6 (d)', () => {
  it('a failed own-delivery parcel names the provider in the reader language (old rows stored « Livraison propre » too)', () => {
    for (const locale of LOCALES) {
      const own = getMessages(locale)['couriers.provider.manual']!;
      const r = renderNotification('shipment_failed', { number: 'CMD-1022', courier: 'Livraison propre', provider: 'manual', reason: 'unreachable' }, locale);
      expect(r.body).toContain(own);
      if (locale !== 'fr') expect(r.body).not.toContain('Livraison propre');
      expect(renderNotification('shipment_failed', { number: 'CMD-1022', courier: 'Livraison propre', reason: 'unreachable' }, locale).body).toContain(own);
      expect(renderNotification('shipment_failed', { number: 'CMD-1022', courier: 'Yalidine', provider: 'yalidine', reason: 'unreachable' }, locale).body).toContain('Yalidine');
    }
  });

  it('a report export is named by its report and format', () => {
    const r = renderNotification('job_finished', { kind: 'export', exportKind: 'report', reportKey: 'payments', format: 'xlsx', label: 'export', name: 'export' }, 'fr');
    expect(`${r.title} ${r.body}`).toContain('Export du rapport « Paiements » (XLSX)');
  });
});

describe('journeys 18/11 J13r-2 / J13r-7 / J13r-11', () => {
  it('a change request carries the moderator message, labelled in the reader language (the free text as written)', () => {
    for (const locale of LOCALES) {
      const r = renderNotification('product_changes_requested', { productId: 'p', name: 'Coque', message: 'ajoutez une photo' }, locale);
      expect(r.body).toContain('ajoutez une photo');
      expect(r.body).not.toBe('ajoutez une photo');
      expect(renderNotification('product_rejected', { productId: 'p', name: 'Robe', message: 'doublon' }, locale).body).toContain('doublon');
      // an old row without message keeps its title only
      expect(renderNotification('product_changes_requested', { productId: 'p', name: 'Coque' }, locale).body).toBe('');
    }
  });
  it('credit counts take the plural form of the reader language', () => {
    expect(renderNotification('credits_removed', { credits: 1, reason: 'x' }, 'fr').title).toBe('1 crédit retiré par Djaber');
    expect(renderNotification('credits_removed', { credits: 10, reason: 'x' }, 'fr').title).toBe('10 crédits retirés par Djaber');
    expect(renderNotification('credits_removed', { credits: 10, reason: 'x' }, 'ar').title).toBe('سحب Djaber 10 أرصدة');
    expect(renderNotification('credits_granted', { credits: 20, reason: 'x' }, 'ar').title).toBe('أضاف Djaber 20 رصيدًا');
    expect(renderNotification('credits_granted', { credits: 1500, reason: 'x' }, 'en').title).toMatch(/^1\s500 credits added by Djaber$/u);
  });
  // workflow test 22/12 (ADW-005): the e-mail subject read « Espace suspendu : content » (the stored value)
  it('workspace.suspended names the reason by its label in the reader language, never by the stored value', () => {
    expect(renderNotification('workspace_suspended', { reason: 'unpaid' }, 'fr').title).toBe('Espace suspendu : Facture impayée');
    expect(renderNotification('workspace_suspended', { reason: 'unpaid' }, 'en').title).toBe('Workspace suspended: Unpaid invoice');
    expect(renderNotification('workspace_suspended', { reason: 'unpaid' }, 'ar').title).toContain('فاتورة غير مدفوعة');
    for (const locale of ['fr', 'ar', 'en'] as const) {
      // the title ends with the label of the reason (`shell.suspendReason.*`), whatever the stored value
      for (const reason of ['fraud', 'unpaid', 'content', 'owner_request', 'other']) {
        const label = getMessages(locale)[`shell.suspendReason.${reason}`]!;
        expect(label).toBeTruthy();
        expect(renderNotification('workspace_suspended', { reason }, locale).title.endsWith(label)).toBe(true);
      }
      expect(renderNotification('workspace_suspended', { reason: 'owner_request' }, locale).title).not.toContain('owner_request');
      // a value this build does not know reads « Autre motif », never the raw value
      expect(renderNotification('workspace_suspended', { reason: 'new_value' }, locale).title).not.toContain('new_value');
    }
  });
  // 04 §16 « suspendNote (detail visible to the merchant) »: the admin's own words are in the notice and its e-mail
  it('workspace.suspended carries the detail typed by the admin when there is one', () => {
    const fr = renderNotification('workspace_suspended', { reason: 'content', note: 'Trois produits contrefaits.' }, 'fr');
    expect(fr.title).toBe('Espace suspendu par Djaber : Contenu non conforme');
    expect(fr.body).toContain('Trois produits contrefaits.');
    expect(renderNotification('workspace_suspended', { reason: 'content', note: '  ' }, 'fr').title).toBe('Espace suspendu : Contenu non conforme');
  });
});
