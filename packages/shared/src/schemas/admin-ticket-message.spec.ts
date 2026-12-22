// ADM-12 — the answer a platform member sends on a ticket (fix 22/12, 04 §11 « two members on one ticket »): it may carry
// the status its sheet shows, so the server can refuse an answer that would reopen a ticket a colleague just resolved.
import { describe, expect, it } from 'vitest';
import { AdminTicketMessageSchema } from './admin-ops';

describe('AdminTicketMessageSchema.expectedStatus', () => {
  it('is optional: an answer without it is read as before', () => {
    const r = AdminTicketMessageSchema.safeParse({ body: 'Bonjour, nous regardons.' });
    expect(r.success).toBe(true);
    expect(r.success && r.data.expectedStatus).toBeUndefined();
    expect(r.success && r.data.isInternal).toBe(false);
  });
  it('accepts every status of a ticket', () => {
    for (const expectedStatus of ['open', 'pending_customer', 'resolved', 'closed']) expect(AdminTicketMessageSchema.safeParse({ body: 'Réponse', expectedStatus }).success).toBe(true);
  });
  it('refuses a value that is not a status, and still refuses an unknown field', () => {
    expect(AdminTicketMessageSchema.safeParse({ body: 'Réponse', expectedStatus: 'done' }).success).toBe(false);
    expect(AdminTicketMessageSchema.safeParse({ body: 'Réponse', version: 3 }).success).toBe(false);
  });
});
