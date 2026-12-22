import { describe, expect, it } from 'vitest';
import type { Product } from '../contracts';
import { appealExpired, appealUsed, moderationView, qtyText, rejectedField, stockSummary, timelineTone, variantPatch, moderationRuleLabels } from './logic';

const detail = (o: Partial<NonNullable<Product['moderationDetail']>> = {}): NonNullable<Product['moderationDetail']> => ({
  status: 'rejected',
  changesRequested: false,
  submittedAt: '2026-10-05T09:12:00.000Z',
  decidedAt: '2026-10-05T10:30:00.000Z',
  decision: 'counterfeit',
  merchantMessage: 'Marque protégée.',
  rejectedFields: ['name', 'images.0'],
  rules: ['2.1'],
  history: [],
  appeal: { status: 'available', deadlineAt: '2026-10-12T10:30:00.000Z', decision: null },
  ...o,
});
const NOW = Date.parse('2026-10-06T00:00:00.000Z');

describe('moderationView', () => {
  it('falls back to the pill when the detail is absent', () => {
    expect(moderationView({ moderation: { status: 'pending' }, moderationDetail: null }).kind).toBe('pending');
    expect(moderationView({ moderation: { status: 'not_required' }, moderationDetail: null }).kind).toBe('none');
    expect(moderationView({ moderation: null, moderationDetail: null }).kind).toBe('none');
  });
  it('rejected with an open window can be appealed', () => {
    const v = moderationView({ moderation: { status: 'rejected' }, moderationDetail: detail() }, { now: NOW });
    expect(v).toMatchObject({ kind: 'rejected', canAppeal: true, decision: 'counterfeit', rejectedFields: ['name', 'images.0'] });
    expect(appealExpired(v, NOW)).toBe(false);
  });
  it('no second appeal: used ⇒ appealed, sent ⇒ appealed at once', () => {
    expect(moderationView({ moderation: { status: 'rejected' }, moderationDetail: detail({ appeal: { status: 'used', deadlineAt: null, decision: null } }) }, { now: NOW })).toMatchObject({ kind: 'appealed', canAppeal: false });
    expect(moderationView({ moderation: { status: 'rejected' }, moderationDetail: detail() }, { now: NOW, appealSent: true })).toMatchObject({ kind: 'appealed', canAppeal: false });
    expect(moderationView({ moderation: { status: 'appealed' }, moderationDetail: detail({ status: 'appealed' }) }, { now: NOW }).canAppeal).toBe(false);
  });
  // MOD-023: what the API sends once the second moderator has maintained the refusal (the appeal keeps the deadline of its answer)
  const HISTORY = [
    { at: '2026-10-05T09:12:00.000Z', status: 'pending', actor: 'merchant' as const, note: 'create' },
    { at: '2026-10-05T10:30:00.000Z', status: 'rejected', actor: 'moderator' as const, note: 'Marque protégée.' },
    { at: '2026-10-05T11:00:00.000Z', status: 'appealed', actor: 'merchant' as const, note: 'Je suis revendeur agréé.' },
    { at: '2026-10-05T15:00:00.000Z', status: 'appeal_rejected', actor: 'moderator' as const, note: ' Le refus est maintenu : retirez la marque. ' },
  ];
  const upheldDetail = (o: Partial<NonNullable<Product['moderationDetail']>> = {}) => detail({ history: HISTORY, appeal: { status: 'used', deadlineAt: '2026-10-06T11:00:00.000Z', decision: 'upheld' }, ...o });
  it('MOD-023: an appeal maintained by the second moderator is a refusal again — banner, message and « Modifier et resoumettre », never « contestation en cours »', () => {
    const v = moderationView({ moderation: { status: 'rejected' }, moderationDetail: upheldDetail() }, { now: NOW });
    expect(v.kind).toBe('rejected');
    expect(v.canAppeal).toBe(false); // one appeal per product
    expect(v.message).toBe('Marque protégée.'); // the first moderator's message stays
    expect(v.upheld).toEqual({ at: '2026-10-05T15:00:00.000Z', note: 'Le refus est maintenu : retirez la marque.' });
    expect(appealUsed(v)).toBe(true);
    expect(appealExpired(v, NOW)).toBe(false);
    // the page that sent the appeal stays open until the answer: the answer wins over the local « sent » flag
    expect(moderationView({ moderation: { status: 'rejected' }, moderationDetail: upheldDetail() }, { now: NOW, appealSent: true }).kind).toBe('rejected');
    // history order does not matter (the newest event is read by date); a decision without a note keeps the date
    const shuffled = moderationView({ moderation: { status: 'rejected' }, moderationDetail: upheldDetail({ history: [HISTORY[3]!, HISTORY[0]!, HISTORY[2]!, HISTORY[1]!] }) }, { now: NOW });
    expect(shuffled.upheld?.at).toBe('2026-10-05T15:00:00.000Z');
    const silent = moderationView({ moderation: { status: 'rejected' }, moderationDetail: upheldDetail({ history: [...HISTORY.slice(0, 3), { ...HISTORY[3]!, note: null }] }) }, { now: NOW });
    expect(silent.upheld).toEqual({ at: '2026-10-05T15:00:00.000Z', note: null });
  });
  it('MOD-023: « contestation en cours » only while the appeal waits', () => {
    const waiting = moderationView({ moderation: { status: 'appealed' }, moderationDetail: detail({ status: 'appealed', history: HISTORY.slice(0, 3), appeal: { status: 'used', deadlineAt: '2026-10-06T11:00:00.000Z', decision: null } }) }, { now: NOW });
    expect(waiting).toMatchObject({ kind: 'appealed', canAppeal: false, upheld: null });
    expect(appealUsed(waiting)).toBe(false);
  });
  it('MOD-023: refused again after the maintained appeal — a plain refusal (no « maintained » line), still no second appeal', () => {
    const again = [...HISTORY, { at: '2026-10-07T09:00:00.000Z', status: 'pending', actor: 'merchant' as const, note: 'update' }, { at: '2026-10-07T10:00:00.000Z', status: 'rejected', actor: 'moderator' as const, note: 'Toujours la marque.' }];
    const v = moderationView({ moderation: { status: 'rejected' }, moderationDetail: upheldDetail({ history: again, merchantMessage: 'Toujours la marque.', decidedAt: '2026-10-07T10:00:00.000Z' }) }, { now: Date.parse('2026-10-08T00:00:00.000Z') });
    expect(v).toMatchObject({ kind: 'rejected', canAppeal: false, upheld: null, message: 'Toujours la marque.' });
    expect(appealUsed(v)).toBe(true);
    // resubmitted after the maintained appeal: it waits, and a never-contested refusal has no « maintained » line either
    expect(moderationView({ moderation: { status: 'pending' }, moderationDetail: upheldDetail({ status: 'pending', history: again.slice(0, 5) }) }).kind).toBe('pending');
    expect(moderationView({ moderation: { status: 'rejected' }, moderationDetail: detail() }, { now: NOW }).upheld).toBeNull();
    expect(appealUsed(moderationView({ moderation: { status: 'rejected' }, moderationDetail: detail() }, { now: NOW }))).toBe(false);
  });
  it('expired window: no appeal, expired state', () => {
    const late = Date.parse('2026-10-13T00:00:00.000Z');
    const v = moderationView({ moderation: { status: 'rejected' }, moderationDetail: detail() }, { now: late });
    expect(v.canAppeal).toBe(false);
    expect(appealExpired(v, late)).toBe(true);
    expect(appealExpired(moderationView({ moderation: { status: 'rejected' }, moderationDetail: detail({ appeal: { status: 'expired', deadlineAt: null, decision: null } }) }), NOW)).toBe(true);
  });
  it('approved keeps the decision date', () => {
    expect(moderationView({ moderation: { status: 'approved' }, moderationDetail: detail({ status: 'approved', decision: null }) })).toMatchObject({ kind: 'approved', decidedAt: '2026-10-05T10:30:00.000Z' });
  });
});

describe('rejectedField', () => {
  it('maps the moderated fields', () => {
    expect(rejectedField('name')).toMatchObject({ field: 'title', index: null });
    expect(rejectedField('description').field).toBe('description');
    expect(rejectedField('price').field).toBe('price');
    expect(rejectedField('categoryId').field).toBe('category');
    expect(rejectedField('images.0')).toMatchObject({ field: 'image', index: 1 });
    expect(rejectedField('image:2')).toMatchObject({ field: 'image', index: 2 });
    expect(rejectedField('images')).toMatchObject({ field: 'image', index: null });
    expect(rejectedField('keywords')).toMatchObject({ field: null, raw: 'keywords' });
  });
});

describe('timelineTone', () => {
  it('colours by status', () => {
    expect(timelineTone('rejected')).toBe('danger');
    expect(timelineTone('appeal_rejected')).toBe('danger'); // MOD-023: the maintained refusal reads as a refusal
    expect(timelineTone('auto_approved')).toBe('success');
    expect(timelineTone('appealed')).toBe('violet');
    expect(timelineTone('pending')).toBe('neutral');
  });
});

const variant = (name: string, stock: number, minStock: number, isActive = true) => ({
  id: name,
  name,
  sku: null,
  attributes: {},
  price: 100,
  costPrice: null,
  stock,
  minStock,
  isActive,
  stockState: (stock <= 0 ? 'out' : stock <= minStock ? 'low' : 'ok') as 'ok' | 'low' | 'out',
});
const DETAIL = { total: null, reserved: 0, availableForAi: 0, lastInventoryAt: null };

describe('stockSummary', () => {
  it('variant product: total, active variants, variants in alert', () => {
    const s = stockSummary({ trackStock: true, hasVariants: true, stock: 16, stockState: 'low', variants: [variant('50', 4, 5), variant('100', 12, 5), variant('set', 0, 2), variant('old', 0, 2, false)], stockDetail: { ...DETAIL, total: 16 } });
    expect(s).toEqual({ tracked: true, total: 16, variants: 3, alerts: 2 });
  });
  it('simple product and service', () => {
    expect(stockSummary({ trackStock: true, hasVariants: false, stock: 2, stockState: 'low', variants: [], stockDetail: DETAIL })).toEqual({ tracked: true, total: 2, variants: 0, alerts: 1 });
    expect(stockSummary({ trackStock: true, hasVariants: false, stock: 20, stockState: 'ok', variants: [], stockDetail: DETAIL }).alerts).toBe(0);
    expect(stockSummary({ trackStock: false, hasVariants: false, stock: null, stockState: 'untracked', variants: [], stockDetail: DETAIL })).toEqual({ tracked: false, total: 0, variants: 0, alerts: 0 });
  });
});

describe('variantPatch', () => {
  const current = { price: 2900, costPrice: 1500, minStock: 5 };
  it('sends only what changed', () => {
    expect(variantPatch(current, { price: '2900', costPrice: '1500', minStock: '5' }, true)).toEqual({ patch: {}, errors: {} });
    expect(variantPatch(current, { price: '3100', costPrice: '', minStock: '8' }, true)).toEqual({ patch: { price: 3100, costPrice: null, minStock: 8 }, errors: {} });
  });
  it('never touches the cost in simple mode', () => {
    expect(variantPatch(current, { price: '2900', costPrice: '', minStock: '5' }, false).patch).toEqual({});
  });
  it('price and threshold are required', () => {
    expect(variantPatch(current, { price: '', costPrice: '1500', minStock: '' }, true).errors).toEqual({ price: 'validation.price', minStock: 'validation.quantity' });
    expect(variantPatch(current, { price: '0', costPrice: '1500', minStock: '0' }, true)).toEqual({ patch: { minStock: 0 }, errors: { price: 'validation.price' } });
  });
});

describe('UX-050 quantities in the product unit', () => {
  const generic = (count: string) => `${count} u`;
  it('uses the unit abbreviation, the generic « u » only without a unit', () => {
    expect(qtyText('10', { abbreviation: 'pc' }, generic)).toBe('10 pc');
    expect(qtyText('10', { abbreviation: 'قطعة' }, generic)).toBe('10 قطعة');
    expect(qtyText('10', null, generic)).toBe('10 u');
    expect(qtyText('3', { abbreviation: '  ' }, generic)).toBe('3 u');
  });
});

describe('moderation rules in words (UX-059)', () => {
  it('a rule code gets its label, a typed reference stays, an unknown code is left out', () => {
    const L: Record<string, string> = { 'products.moderation.rule.auto_banned_word': 'mot interdit dans la fiche' };
    const t = Object.assign((k: string) => L[k] ?? k, { has: (k: string) => k in L });
    expect(moderationRuleLabels(['auto_banned_word', '2.1', 'some_rule_code'], t)).toEqual(['mot interdit dans la fiche', '2.1']);
  });
});
