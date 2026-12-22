// ADM-12 — two members on one ticket (run of 22/12, SUP-013).
import { describe, expect, it } from 'vitest';
import { answerGuard, ticketConflictKey, ticketConflictStatus } from './ticket-conflict';

describe('ticketConflictStatus', () => {
  it('reads the status of a 409 CONFLICT', () => {
    expect(ticketConflictStatus({ status: 409, code: 'CONFLICT', details: { status: 'resolved' } })).toBe('resolved');
    expect(ticketConflictStatus({ status: 409, code: 'CONFLICT', details: { status: 'closed' } })).toBe('closed');
  });
  it('is null for another refusal, or a conflict that carries no known status', () => {
    expect(ticketConflictStatus({ status: 409, code: 'TICKET_CLOSED', details: { status: 'closed' } })).toBeNull();
    expect(ticketConflictStatus({ status: 422, code: 'VALIDATION_ERROR' })).toBeNull();
    expect(ticketConflictStatus({ status: 409, code: 'CONFLICT' })).toBeNull();
    expect(ticketConflictStatus({ status: 409, code: 'CONFLICT', details: { status: 'done' } })).toBeNull();
    expect(ticketConflictStatus(null)).toBeNull();
  });
});

describe('ticketConflictKey', () => {
  it('one sentence for « résolu par un autre membre », one for « clos », one for any other change', () => {
    expect(ticketConflictKey('resolved')).toBe('adminSupport.conflict.resolved');
    expect(ticketConflictKey('closed')).toBe('adminSupport.conflict.closed');
    expect(ticketConflictKey('open')).toBe('adminSupport.conflict.changed');
    expect(ticketConflictKey('pending_customer')).toBe('adminSupport.conflict.changed');
  });
});

describe('answerGuard', () => {
  it('a public answer carries the status the sheet shows', () => {
    expect(answerGuard({ status: 'open' }, false)).toEqual({ expectedStatus: 'open' });
    expect(answerGuard({ status: 'resolved' }, false)).toEqual({ expectedStatus: 'resolved' });
  });
  it('an internal note carries none', () => {
    expect(answerGuard({ status: 'open' }, true)).toEqual({});
  });
});
