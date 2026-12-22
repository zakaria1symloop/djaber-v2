// 409 CONFLICT of a write (api-contract §1.8) — what a dialog can say about it (run of 22/12, SUP-010).
import { describe, expect, it } from 'vitest';
import { ApiError } from './api';
import { conflictFieldKeys, conflictOf } from './conflict';

const err = (status: number, code: string, extra: Record<string, unknown> = {}) => new ApiError(status, { code, message: 'x', ref: 'r', ...extra } as never);

describe('conflictOf', () => {
  it('reads the fresh record, the actor and the time of a versioned write', () => {
    expect(conflictOf(err(409, 'CONFLICT', { details: { current: { version: 4 }, changedBy: { firstName: 'Amina', lastName: 'B.' }, changedAt: '2026-12-22T10:00:00.000Z' } }))).toEqual({ current: { version: 4 }, changedBy: 'Amina B.', changedAt: '2026-12-22T10:00:00.000Z' });
  });
  it('is null for another code or status', () => {
    expect(conflictOf(err(409, 'TICKET_CLOSED'))).toBeNull();
    expect(conflictOf(err(422, 'VALIDATION_ERROR'))).toBeNull();
    expect(conflictOf(new Error('network'))).toBeNull();
  });
});

describe('conflictFieldKeys', () => {
  it('a key already used: the sentence of the field named by the refusal', () => {
    expect(conflictFieldKeys(err(409, 'CONFLICT', { fields: { key: 'validation.taken' } }))).toEqual(['validation.taken']);
  });
  it('two fields with the same sentence say it once', () => {
    expect(conflictFieldKeys(err(409, 'CONFLICT', { fields: { key: 'validation.taken', slug: 'validation.taken' } }))).toEqual(['validation.taken']);
  });
  it('a record changed by someone else names no field', () => {
    expect(conflictFieldKeys(err(409, 'CONFLICT', { details: { status: 'resolved' } }))).toEqual([]);
  });
  it('a validation error is not a conflict', () => {
    expect(conflictFieldKeys(err(422, 'VALIDATION_ERROR', { fields: { key: 'validation.format' } }))).toEqual([]);
    expect(conflictFieldKeys(null)).toEqual([]);
  });
});
