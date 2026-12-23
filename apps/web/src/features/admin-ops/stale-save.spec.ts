// PFS-018 (fix 22/12, run of the workflow case): two tabs on /admin/settings — tab A saved « Appareils par compte » 21,
// tab B, not reloaded, saved the impersonation window and put 20 back without a word. The save now carries the version the
// tab read; the server refuses a stale one (409) and the form keeps what was typed while the untouched fields follow.
import { describe, expect, it } from 'vitest';
import { rebaseDraft, sameValues, staleSaveParams } from './logic';

describe('a draft whose base moved (another member saved meanwhile)', () => {
  const read = { impersonationMinutes: '30', maxDevices: '20', trialDays: '14' };
  it('the run of PFS-018: my field stays, the field the other tab changed follows the server', () => {
    const draft = { ...read, impersonationMinutes: '45' }; // tab B typed the impersonation window only
    const current = { ...read, maxDevices: '21' }; // tab A saved 21 meanwhile
    expect(rebaseDraft(draft, read, current)).toEqual({ impersonationMinutes: '45', maxDevices: '21', trialDays: '14' });
  });
  it('the same field changed on both sides: mine is kept (the admin was told and saves again knowingly)', () => {
    expect(rebaseDraft({ ...read, maxDevices: '25' }, read, { ...read, maxDevices: '21' }).maxDevices).toBe('25');
  });
  it('nothing typed ⇒ the draft is the server version; nothing moved ⇒ the draft is unchanged', () => {
    const current = { ...read, trialDays: '21' };
    expect(rebaseDraft(read, read, current)).toEqual(current);
    const draft = { ...read, trialDays: '7' };
    expect(rebaseDraft(draft, read, read)).toEqual(draft);
  });
  it('sameValues compares two readings field by field', () => {
    expect(sameValues(read, { ...read })).toBe(true);
    expect(sameValues(read, { ...read, maxDevices: '21' })).toBe(false);
  });
});

describe('« Modifié par {name} {ago} » of a stale save', () => {
  const ago = (iso: string | null) => `il y a 2 min (${iso})`;
  it('names the member who saved and the age', () => {
    expect(staleSaveParams({ changedBy: 'Karim Benali', changedAt: '2026-12-22T13:40:00.000Z' }, 'un autre membre', ago)).toEqual({ name: 'Karim Benali', ago: 'il y a 2 min (2026-12-22T13:40:00.000Z)' });
  });
  it('an unknown author is « un autre membre », an unknown date leaves the age out', () => {
    expect(staleSaveParams({ changedBy: '  ', changedAt: null }, 'un autre membre', ago)).toEqual({ name: 'un autre membre', ago: '' });
  });
});
