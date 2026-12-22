// ADM-04 « Dupliquer » (21/12): what the create dialog is prefilled with and what it sends.
import type { PlanAdminDto } from '@djaber/shared';
import { describe, expect, it } from 'vitest';
import { draftOf, duplicateDraft, EMPTY_PLAN, hasOneLimit, toPlanInput, yearlyDiscount } from './draft';

const pro = {
  id: 'p1',
  slug: 'pro',
  name: 'Pro',
  description: 'Pour les boutiques qui vendent tous les jours',
  nameI18n: { fr: 'Pro', ar: 'احترافي', en: 'Pro' },
  descriptionI18n: { fr: 'Pour les boutiques qui vendent tous les jours', ar: 'للمتاجر التي تبيع كل يوم', en: 'For shops that sell every day' },
  priceMonthly: 4900,
  priceYearly: 49000,
  yearlyDiscountPct: 17,
  trialDays: 14,
  limits: { maxPages: 5, maxAgents: 5, maxProducts: -1, maxConversationsPerMonth: -1, maxMembers: 10, monthlyCredits: 5000, features: ['voice_notes'] },
  isFeatured: true,
  version: 3,
  isActive: true,
  isVisible: true,
  archivedAt: null,
  subscribers: 12,
  maxApiKeys: 5,
  maxWebhooks: 5,
  syncHistoryDays: 90,
  features: ['voice_notes', 'api_keys'],
  sortOrder: 3,
  actions: [],
} as unknown as PlanAdminDto;

describe('ADM-04 « Dupliquer »', () => {
  it('copies the plan, its Arabic and English descriptions included, asks a new slug and opens with « Populaire » unticked', () => {
    const d = duplicateDraft(pro);
    expect(d).toMatchObject({
      slug: '',
      nameFr: 'Pro',
      nameAr: 'احترافي',
      nameEn: 'Pro',
      description: 'Pour les boutiques qui vendent tous les jours',
      descriptionAr: 'للمتاجر التي تبيع كل يوم',
      descriptionEn: 'For shops that sell every day',
      priceMonthly: '4900',
      priceYearly: '49000',
      trialDays: '14',
      sortOrder: '3',
      maxPages: '5',
      maxProducts: '-1',
      monthlyCredits: '5000',
      maxApiKeys: '5',
      syncHistoryDays: '90',
      features: ['voice_notes', 'api_keys'],
      isActive: true,
      isVisible: true,
    });
    // one plan only is « Populaire »: the copy never takes it by itself
    expect(d.isFeatured).toBe(false);
    // the editor still reads the plan as it is
    expect(draftOf(pro)).toMatchObject({ slug: 'pro', isFeatured: true });
  });

  it('sends the three descriptions and the three boxes of the dialog', () => {
    const body = toPlanInput({ ...duplicateDraft(pro), slug: 'Pro-Plus ' });
    expect(body).toMatchObject({
      slug: 'pro-plus',
      name: { fr: 'Pro', ar: 'احترافي', en: 'Pro' },
      description: { fr: 'Pour les boutiques qui vendent tous les jours', ar: 'للمتاجر التي تبيع كل يوم', en: 'For shops that sell every day' },
      priceMonthly: 4900,
      maxProducts: -1,
      isActive: true,
      isVisible: true,
      isFeatured: false,
    });
  });

  it('« Actif (souscriptible) » unticked is sent as false (it used not to be sent at all)', () => {
    expect(toPlanInput({ ...duplicateDraft(pro), isActive: false }).isActive).toBe(false);
    expect(toPlanInput({ ...EMPTY_PLAN, nameFr: 'Essai' }).isActive).toBe(true);
    // ticking « Populaire » by hand is sent: the server then removes it from the other plan
    expect(toPlanInput({ ...duplicateDraft(pro), isFeatured: true }).isFeatured).toBe(true);
  });

  it('a plan without Arabic / English description sends the French one alone; without a French one, none', () => {
    const frOnly = { ...pro, descriptionI18n: { fr: 'Seulement en français', ar: '', en: '' } } as PlanAdminDto;
    expect(toPlanInput(duplicateDraft(frOnly)).description).toEqual({ fr: 'Seulement en français' });
    expect('description' in toPlanInput({ ...duplicateDraft(pro), description: '  ' })).toBe(false);
  });

  it('keeps the form rules: one limit at least, automatic yearly discount', () => {
    expect(hasOneLimit(duplicateDraft(pro))).toBe(true);
    expect(hasOneLimit(EMPTY_PLAN)).toBe(false);
    expect(yearlyDiscount(duplicateDraft(pro))).toBe(17);
  });
});
