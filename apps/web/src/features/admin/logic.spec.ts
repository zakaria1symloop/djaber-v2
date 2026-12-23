// M10 web-a — pure helpers of the admin shell: guard decision, impersonation clock, platform permission mirror,
// audit diff lines, reason rule, plan form rules.
import { algiersDayOf, platformCan } from '@djaber/shared';
import { describe, expect, it } from 'vitest';
import { decideAdmin } from '@/lib/guards';
import { impersonation, minutesLeft } from '@/lib/impersonation';
import { NO_ERRORS, reasonOk, without } from './dialog-kit';
import { adminReason } from './reasons';
import { courierLabel, ledgerReason, paymentMethodLabel } from './ui';
import { EMPTY_PLAN, hasOneLimit, yearlyDiscount } from './plans/form';
import { creditsText, workspaceIdentity, workspacePill } from './workspaces/status';

// super admin bug hunt 01/12: two workspaces of the same name in the selectors (promo code, subscription, payment, ticket…)
describe('workspaceIdentity', () => {
  // UX-149 (tester 07/12 point 27, workflow test 22/12 AUD-007): the slug keeps the shop's first name — the owner's e-mail is enough
  it('the owner e-mail, never the slug (an account owns one shop: name + owner is unique); a workspace without owner keeps its slug', () => {
    const a = workspaceIdentity({ slug: 'over-s-shop-614fea9b', owner: { email: 'a@mail.dz' } });
    expect(a).toBe('a@mail.dz');
    expect(workspaceIdentity({ slug: 'over-s-shop-614fea9b', owner: { email: 'b@mail.dz' } })).not.toBe(a);
    expect(workspaceIdentity({ slug: 'boutique-qa', owner: { email: '' } })).toBe('boutique-qa');
    expect(workspaceIdentity({ slug: 'boutique-qa', owner: null })).toBe('boutique-qa');
  });
});

describe('decideAdmin (02 §2.3)', () => {
  const base = { pathname: '/admin/plans', search: '' };
  it('waits while loading, shows the expired / error states', () => {
    expect(decideAdmin({ ...base, status: 'loading', platformRole: null })).toEqual({ kind: 'wait' });
    expect(decideAdmin({ ...base, status: 'expired', platformRole: 'super_admin' })).toEqual({ kind: 'state', state: 'session-expired' });
    expect(decideAdmin({ ...base, status: 'error', platformRole: null })).toEqual({ kind: 'state', state: 'error' });
  });
  it('sends anonymous visitors to the login with the return path', () => {
    expect(decideAdmin({ ...base, status: 'anonymous', platformRole: null })).toEqual({ kind: 'redirect', to: '/login?returnTo=%2Fadmin%2Fplans' });
  });
  it('403 without a platform role, renders for every platform role (no workspace needed)', () => {
    expect(decideAdmin({ ...base, status: 'authenticated', platformRole: 'none' })).toEqual({ kind: 'state', state: 'forbidden' });
    for (const r of ['super_admin', 'support', 'moderator', 'finance', 'read']) expect(decideAdmin({ ...base, status: 'authenticated', platformRole: r })).toEqual({ kind: 'render' });
  });
});

describe('platform permission mirror (01 §3.2)', () => {
  it('every role reads every area; impersonation only super admin + support; credits support/finance', () => {
    for (const r of ['super_admin', 'support', 'moderator', 'finance', 'read']) expect(platformCan(r, 'admin.audit.read')).toBe(true);
    expect(platformCan('support', 'admin.workspaces.impersonate')).toBe(true);
    expect(platformCan('moderator', 'admin.workspaces.impersonate')).toBe(false);
    expect(platformCan('finance', 'admin.workspaces.credits')).toBe(true);
    expect(platformCan('read', 'admin.billing.write')).toBe(false);
    expect(platformCan('none', 'admin.overview.read')).toBe(false);
    expect(platformCan(null, 'admin.overview.read')).toBe(false);
  });
});

describe('read-only impersonation store (D21-bis)', () => {
  it('counts whole minutes left, never negative', () => {
    const now = Date.parse('2026-10-13T10:00:00Z');
    expect(minutesLeft('2026-10-13T10:30:00Z', now)).toBe(30);
    expect(minutesLeft('2026-10-13T10:00:30Z', now)).toBe(1);
    expect(minutesLeft('2026-10-13T09:59:00Z', now)).toBe(0);
  });
  it('start → expired → clear; expiry only marks an active session', () => {
    const events: string[] = [];
    const off = impersonation.on((e) => events.push(e));
    impersonation.markExpired();
    expect(impersonation.isExpired()).toBe(false);
    impersonation.start({ sessionId: 's', token: 't', expiresAt: '2026-10-13T10:30:00Z', workspaceId: 'w', workspaceName: 'Boutique' });
    expect(impersonation.get()?.workspaceName).toBe('Boutique');
    impersonation.markExpired();
    expect(impersonation.isExpired()).toBe(true);
    impersonation.clear();
    expect(impersonation.get()).toBeNull();
    expect(impersonation.isExpired()).toBe(false);
    expect(events).toEqual(['changed', 'expired', 'changed', 'changed']);
    off();
  });
});

describe('admin form rules', () => {
  it('reason ≥ 10 characters (ADMIN_REASON_REQUIRED)', () => {
    expect(reasonOk('court')).toBe(false);
    expect(reasonOk('   123456789  ')).toBe(false);
    expect(reasonOk('Ticket #4821 vérifié')).toBe(true);
  });
  it('plan: at least one limit ≠ 0 (−1 = illimité), yearly discount shown', () => {
    expect(hasOneLimit({ ...EMPTY_PLAN, maxPages: '0', maxAgents: '0' })).toBe(false);
    expect(hasOneLimit({ ...EMPTY_PLAN, maxProducts: '-1' })).toBe(true);
    expect(yearlyDiscount({ ...EMPTY_PLAN, priceMonthly: '9900', priceYearly: '99000' })).toBe(17);
    expect(yearlyDiscount({ ...EMPTY_PLAN, priceMonthly: '', priceYearly: '99000' })).toBeNull();
  });
  it('workspace pill: SUSPENDU / SUPPRESSION win over the subscription state', () => {
    expect(workspacePill({ status: 'suspended', subscriptionStatus: 'active' }).key).toBe('enum.Workspace.status.suspended');
    expect(workspacePill({ status: 'active', subscriptionStatus: 'expired' }).key).toBe('enum.Subscription.status.expired');
  });
});

describe('promo code validity in the edit dialog (tester report 22/10 UX-028)', () => {
  it('a bound stored as Algiers midnight in UTC is shown as its Algiers day, never the day before', () => {
    expect(algiersDayOf('2026-10-21T23:00:00.000Z')).toBe('2026-10-22');
    expect(algiersDayOf('2026-10-29T22:59:59.000Z')).toBe('2026-10-29');
  });
});

describe('workspace credits figure (recette 11/11 M-31)', () => {
  const num = (n: number) => String(n);
  const t = (key: string, p?: Record<string, string | number>) => (key === 'admin.common.unlimited' ? 'illimité' : `packs ${p?.used} / ${p?.count}`);
  it('plan of the month, then the packs used / bought — both counting up (retest 11/11)', () => {
    expect(creditsText({ used: 2000, limit: 2000, pack: 4973, packTotal: 5000 }, num, t)).toBe('2000 / 2000 · packs 27 / 5000');
    expect(creditsText({ used: 2000, limit: 2000, pack: 5000 }, num, t)).toBe('2000 / 2000 · packs 0 / 5000');
    expect(creditsText({ used: 120, limit: 3000, pack: 0 }, num, t)).toBe('120 / 3000');
  });
  it('an unlimited plan reads « illimité », never « / -1 »', () => {
    expect(creditsText({ used: 40, limit: -1, pack: 0 }, num, t)).toBe('40 / illimité');
  });
});

describe('admin reasons and coded values (full-test 15/11 ADMIN-05 / ADMIN-19)', () => {
  const messages: Record<string, string> = {
    'admin.reason.ACCOUNT_OWNS_WORKSPACE': 'Cet utilisateur possède « {workspace} » : transférez la propriété ou supprimez l’espace d’abord.',
    'error.ACCOUNT_OWNS_WORKSPACE': 'Supprimez votre espace d’abord.',
    'error.FORBIDDEN': 'Action non autorisée.',
    'credits.reason.renewal': 'Renouvellement du plan',
    'credits.reason.pack': 'Pack de {credits} crédits',
    'admin.subs.provider.chargily': 'Chargily (CIB / Edahabia)',
    'couriers.provider.zrexpress': 'ZR Express',
    'credits.reason.planChange': 'Changement de plan : crédits restants de l’ancien plan',
    'adminSupport.plan.starter': 'Starter',
  };
  const t = Object.assign((key: string, p?: Record<string, unknown>) => (messages[key] ?? key).replace(/\{(\w+)\}/g, (_, k: string) => String(p?.[k] ?? '')), { has: (key: string) => key in messages });
  it('an admin menu speaks about the account, not to the merchant', () => {
    expect(adminReason(t as never, { reasonCode: 'ACCOUNT_OWNS_WORKSPACE' }, { workspace: 'Boutique Test' })).toBe('Cet utilisateur possède « Boutique Test » : transférez la propriété ou supprimez l’espace d’abord.');
    expect(adminReason(t as never, { reasonCode: 'FORBIDDEN' })).toBe('Action non autorisée.');
  });
  it('ledger reasons, payment methods and couriers read as words', () => {
    expect(ledgerReason(t as never, 'renewal', 'renewal', 300)).toBeNull();
    expect(ledgerReason(t as never, 'pack_purchase', 'pack:pack-500', 500)).toBe('Pack de 500 crédits');
    expect(ledgerReason(t as never, 'grant', 'Geste commercial après incident', 50)).toBe('Geste commercial après incident');
    // UX-146 (03/12): never the stored « plan_change:starter »
    expect(ledgerReason(t as never, 'adjustment', 'plan_change:starter', -1500)).toBe('Changement de plan : crédits restants de l’ancien plan · Starter');
    expect(ledgerReason(t as never, 'adjustment', 'plan_change:business', -1500)).toBe('Changement de plan : crédits restants de l’ancien plan · business');
    expect(paymentMethodLabel(t as never, 'chargily')).toBe('Chargily (CIB / Edahabia)');
    expect(courierLabel(t as never, 'zrexpress')).toBe('ZR Express');
  });
});

describe('dialog errors (QA 13/12)', () => {
  it('editing a field removes its message and the form one, and keeps the others', () => {
    const e = { form: 'x', fields: { amount: 'a', reference: 'b' } };
    expect(without(e, 'amount')).toEqual({ form: null, fields: { reference: 'b' } });
    expect(without({ form: null, fields: { reference: 'b' } }, 'amount')).toEqual({ form: null, fields: { reference: 'b' } });
    expect(without(NO_ERRORS, 'amount')).toBe(NO_ERRORS); // nothing to clear ⇒ no new render
  });
});
