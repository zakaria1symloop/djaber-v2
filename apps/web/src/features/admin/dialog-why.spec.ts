import { describe, expect, it } from 'vitest';
import type { TFunction } from '@/lib/i18n';
import { blockingFields, whyDisabled } from './dialog-why';

const t = ((key: string, p?: Record<string, unknown>) => `${key}${p ? ` ${JSON.stringify(p)}` : ''}`) as unknown as TFunction;

describe('admin dialogs — a greyed primary action says why (super admin test 22/12)', () => {
  it('a reason shorter than its minimum blocks, an empty one too, and it is named once', () => {
    expect(blockingFields([{ label: 'Raison', required: true, value: 'court', reasonMin: 10 }])).toEqual([{ kind: 'reason', label: 'Raison', min: 10 }]);
    expect(blockingFields([{ label: 'Raison', required: true, value: '   ', reasonMin: 10 }])).toEqual([{ kind: 'reason', label: 'Raison', min: 10 }]);
    expect(blockingFields([{ label: 'Raison', required: true, value: 'assez longue', reasonMin: 10 }])).toEqual([]);
    // spaces around do not count
    expect(blockingFields([{ label: 'Raison', required: true, value: '  123456789  ', reasonMin: 10 }])).toHaveLength(1);
  });
  it('a required field left empty blocks; an optional one never does', () => {
    expect(blockingFields([{ label: 'Crédits', required: true, value: '' }, { label: 'Ticket', required: false, value: '' }, { label: 'E-mail', required: true, value: 'a@djaber.ai' }])).toEqual([{ kind: 'required', label: 'Crédits' }]);
  });
  it('says nothing while the action is available', () => {
    expect(whyDisabled(t, { disabled: false, blocking: [{ kind: 'required', label: 'Crédits' }] })).toBeNull();
  });
  it('names the fields to fill and the reason, in the order of the form', () => {
    const text = whyDisabled(t, { disabled: true, blocking: [{ kind: 'required', label: 'Crédits' }, { kind: 'required', label: 'Plan' }, { kind: 'reason', label: 'Raison', min: 10 }] })!;
    expect(text).toBe('admin.common.why.required {"fields":"Crédits, Plan"} admin.common.why.reason {"label":"Raison","min":10}');
  });
  it('the dialog\'s own sentence wins (nothing changed, the same value picked)', () => {
    expect(whyDisabled(t, { disabled: true, explicit: ' Ce niveau est déjà celui de la boutique. ', blocking: [{ kind: 'reason', label: 'Raison', min: 10 }] })).toBe('Ce niveau est déjà celui de la boutique.');
  });
  it('a field without a label is still counted, and a cause the form cannot show still gets a true sentence', () => {
    expect(whyDisabled(t, { disabled: true, blocking: [{ kind: 'required', label: '' }] })).toBe('admin.common.why.requiredUnnamed');
    expect(whyDisabled(t, { disabled: true, blocking: [{ kind: 'reason', label: '', min: 10 }] })).toBe('admin.common.why.reasonUnnamed {"min":10}');
    expect(whyDisabled(t, { disabled: true, blocking: [] })).toBe('admin.common.why.generic');
  });
});
