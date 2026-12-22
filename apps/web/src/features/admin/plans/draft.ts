// ADM-04 plan form state shared by DLG "Créer un plan", « Dupliquer » and the inline editor: the draft (strings, as typed)
// and its pure mapping from a plan (`draftOf`, `duplicateDraft`) and to the API body (`toPlanInput`).
// −1 = illimité; at least one limit > 0 (AT-BIL-09); yearly discount shown automatically.
import type { AdminCreatePlanInput, PlanAdminDto } from '@djaber/shared';

export type PlanDraft = {
  slug: string;
  nameFr: string;
  nameAr: string;
  nameEn: string;
  description: string;
  /** Arabic / English descriptions: the forms edit the French one; these are carried as they are (a copy keeps its source's) */
  descriptionAr: string;
  descriptionEn: string;
  priceMonthly: string;
  priceYearly: string;
  trialDays: string;
  sortOrder: string;
  maxPages: string;
  maxAgents: string;
  maxProducts: string;
  maxConversationsPerMonth: string;
  maxMembers: string;
  monthlyCredits: string;
  maxApiKeys: string;
  maxWebhooks: string;
  syncHistoryDays: string;
  features: string[];
  isActive: boolean;
  isFeatured: boolean;
  isVisible: boolean;
};

export const LIMIT_KEYS = ['maxPages', 'maxAgents', 'maxProducts', 'maxConversationsPerMonth', 'maxMembers', 'monthlyCredits'] as const;

export const EMPTY_PLAN: PlanDraft = {
  slug: '',
  nameFr: '',
  nameAr: '',
  nameEn: '',
  description: '',
  descriptionAr: '',
  descriptionEn: '',
  priceMonthly: '',
  priceYearly: '',
  trialDays: '',
  sortOrder: '',
  maxPages: '',
  maxAgents: '',
  maxProducts: '',
  maxConversationsPerMonth: '',
  maxMembers: '',
  monthlyCredits: '',
  maxApiKeys: '',
  maxWebhooks: '',
  syncHistoryDays: '',
  features: [],
  isActive: true,
  isFeatured: false,
  isVisible: true,
};

const s = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n));
export const draftOf = (p: PlanAdminDto): PlanDraft => ({
  slug: p.slug,
  nameFr: p.nameI18n?.fr ?? p.name,
  nameAr: p.nameI18n?.ar ?? '',
  nameEn: p.nameI18n?.en ?? '',
  description: p.descriptionI18n?.fr ?? p.description ?? '',
  descriptionAr: p.descriptionI18n?.ar ?? '',
  descriptionEn: p.descriptionI18n?.en ?? '',
  priceMonthly: s(p.priceMonthly),
  priceYearly: s(p.priceYearly),
  trialDays: s(p.trialDays),
  sortOrder: s(p.sortOrder),
  maxPages: s(p.limits.maxPages),
  maxAgents: s(p.limits.maxAgents),
  maxProducts: s(p.limits.maxProducts),
  maxConversationsPerMonth: s(p.limits.maxConversationsPerMonth),
  maxMembers: s(p.limits.maxMembers),
  monthlyCredits: s(p.limits.monthlyCredits),
  maxApiKeys: s(p.maxApiKeys),
  maxWebhooks: s(p.maxWebhooks),
  syncHistoryDays: s(p.syncHistoryDays),
  features: [...(p.features ?? p.limits.features ?? [])],
  isActive: p.isActive,
  isFeatured: p.isFeatured,
  isVisible: p.isVisible,
});

/**
 * « Dupliquer » (21/12): the create dialog prefilled with the plan, its Arabic and English descriptions included; a new
 * slug is asked, and « Populaire » opens unticked — one plan only carries it, the copy never takes it by itself.
 */
export const duplicateDraft = (p: PlanAdminDto): PlanDraft => ({ ...draftOf(p), slug: '', isFeatured: false });

/** "-1" / "12 000" → number ("" → undefined). */
const num = (v: string) => {
  const x = v.trim().replace(/\s/g, '');
  if (x === '') return undefined;
  const n = Number(x);
  return Number.isFinite(n) ? Math.trunc(n) : undefined;
};

export function toPlanInput(d: PlanDraft): Omit<AdminCreatePlanInput, 'slug'> & { slug?: string } {
  return {
    slug: d.slug.trim().toLowerCase() || undefined,
    name: { fr: d.nameFr.trim(), ...(d.nameAr.trim() ? { ar: d.nameAr.trim() } : {}), ...(d.nameEn.trim() ? { en: d.nameEn.trim() } : {}) },
    // no French description ⇒ no description at all (the AR / EN ones are never sent alone)
    ...(d.description.trim() ? { description: { fr: d.description.trim(), ...(d.descriptionAr.trim() ? { ar: d.descriptionAr.trim() } : {}), ...(d.descriptionEn.trim() ? { en: d.descriptionEn.trim() } : {}) } } : {}),
    priceMonthly: num(d.priceMonthly) ?? 0,
    priceYearly: num(d.priceYearly) ?? 0,
    trialDays: num(d.trialDays),
    sortOrder: num(d.sortOrder),
    maxPages: num(d.maxPages) ?? 0,
    maxAgents: num(d.maxAgents) ?? 0,
    maxProducts: num(d.maxProducts) ?? 0,
    maxConversationsPerMonth: num(d.maxConversationsPerMonth) ?? 0,
    maxMembers: num(d.maxMembers) ?? 0,
    monthlyCredits: num(d.monthlyCredits) ?? 0,
    maxApiKeys: num(d.maxApiKeys),
    maxWebhooks: num(d.maxWebhooks),
    syncHistoryDays: num(d.syncHistoryDays),
    features: d.features,
    // 21/12: « Actif (souscriptible) » was never sent — unticking it did nothing
    isActive: d.isActive,
    isVisible: d.isVisible,
    isFeatured: d.isFeatured,
  };
}

/** AT-BIL-09: every limit 0 ⇒ invalid (−1 counts as > 0: unlimited). */
export const hasOneLimit = (d: PlanDraft) => LIMIT_KEYS.some((k) => {
  const n = num(d[k]);
  return n !== undefined && n !== 0;
});

/** "−17 %" — yearly price vs 12 × monthly. */
export const yearlyDiscount = (d: PlanDraft): number | null => {
  const m = num(d.priceMonthly);
  const y = num(d.priceYearly);
  if (!m || !y || m <= 0) return null;
  return Math.round((1 - y / (m * 12)) * 100);
};
