// PV Djaber 28/12/2026 point 3 — who is asked for the shop's phone (`shopPhoneMissing`).
import { describe, expect, it } from 'vitest';
import { shopPhoneMissing } from './shop-phone-gate';

const base = { workspace: { phone: null as string | null }, canSettings: true, readOnly: false, impersonating: false };

describe('shopPhoneMissing (PV 28/12 point 3)', () => {
  it('a shop without phone, seen by the owner or an admin ⇒ asked', () => {
    expect(shopPhoneMissing(base)).toBe(true);
    expect(shopPhoneMissing({ ...base, workspace: { phone: '  ' } })).toBe(true);
  });
  it('a phone already set ⇒ not asked', () => {
    expect(shopPhoneMissing({ ...base, workspace: { phone: '0555123456' } })).toBe(false);
  });
  it('an operator, a read-only member or a super admin acting as the shop ⇒ not stopped', () => {
    expect(shopPhoneMissing({ ...base, canSettings: false })).toBe(false);
    expect(shopPhoneMissing({ ...base, readOnly: true })).toBe(false);
    expect(shopPhoneMissing({ ...base, impersonating: true })).toBe(false);
    expect(shopPhoneMissing({ ...base, workspace: null })).toBe(false);
  });
});
