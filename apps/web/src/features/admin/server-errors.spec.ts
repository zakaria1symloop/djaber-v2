// Mapping of an API refusal onto the fields of an admin dialog (`toServerErrors`). Run of 22/12 (PRS-001): a new preset with
// a key already taken read « Modifié entre-temps, rechargez. » under the key — the server names the field
// (`409 CONFLICT`, `fields.key = validation.taken`) and that field's own sentence is the one to show.
import { describe, expect, it } from 'vitest';
import { ApiError } from '@/lib/api';
import { toServerErrors } from './dialog-kit';

const TEXT: Record<string, string> = {
  'validation.taken': 'Déjà utilisé : choisissez une autre valeur.',
  'validation.length': 'Longueur invalide.',
  'error.CONFLICT': 'Modifié entre-temps, rechargez.',
};
const t = Object.assign((k: string) => TEXT[k] ?? k, { has: (k: string) => k in TEXT }) as never;
const err = (status: number, code: string, message: string, fields?: Record<string, string>) => new ApiError(status, { code, message, ref: 'r', ...(fields ? { fields } : {}) } as never);

describe('toServerErrors', () => {
  it('a key already used: « Déjà utilisé… » under the key, nothing at the form level', () => {
    const out = toServerErrors(err(409, 'CONFLICT', 'Modifié entre-temps, rechargez.', { key: 'validation.taken' }), t, ['key', 'name'], { CONFLICT: 'key' });
    expect(out).toEqual({ form: null, fields: { key: 'Déjà utilisé : choisissez une autre valeur.' } });
  });
  it('a conflict that names no field keeps the sentence of the refusal under the mapped field', () => {
    const out = toServerErrors(err(409, 'CONFLICT', 'Modifié entre-temps, rechargez.'), t, ['key'], { CONFLICT: 'key' });
    expect(out).toEqual({ form: null, fields: { key: 'Modifié entre-temps, rechargez.' } });
  });
  it('the reason rule is unchanged: the sentence of the refusal, not the generic field text', () => {
    const out = toServerErrors(err(422, 'ADMIN_REASON_REQUIRED', 'Raison obligatoire (10 caractères minimum).', { reason: 'validation.length' }), t, ['reason'], { ADMIN_REASON_REQUIRED: 'reason' });
    expect(out).toEqual({ form: null, fields: { reason: 'Raison obligatoire (10 caractères minimum).' } });
  });
});
