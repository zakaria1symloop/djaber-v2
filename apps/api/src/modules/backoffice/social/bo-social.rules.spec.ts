import { aiRatePct, deliveryKind, groupErrors, hourBuckets, isReleased, likePattern, pageFigures, pageSort, periodSince, publicExternalId, safeErrorText } from './bo-social.rules';

describe('Réseaux sociaux — figures of a page', () => {
  it('the period is rolling and ends now', () => {
    const now = new Date('2026-12-23T10:00:00Z');
    expect(periodSince('24h', now).toISOString()).toBe('2026-12-22T10:00:00.000Z');
    expect(periodSince('7d', now).toISOString()).toBe('2026-12-16T10:00:00.000Z');
    expect(periodSince('30d', now).toISOString()).toBe('2026-11-23T10:00:00.000Z');
  });
  it('the AI rate is a whole percentage, absent when nothing was received', () => {
    expect(aiRatePct(412, 396)).toBe(96);
    expect(aiRatePct(3, 1)).toBe(33);
    expect(aiRatePct(0, 0)).toBeNull();
    expect(aiRatePct(5, 9)).toBe(100);
  });
  it('figures of a row: missing counters read 0, the answered ones never exceed the received ones', () => {
    expect(pageFigures(undefined)).toEqual({ received: 0, aiAnswered: 0, aiRatePct: null, orders: 0 });
    expect(pageFigures({ received: 10, answered: 12, orders: 2 })).toEqual({ received: 10, aiAnswered: 10, aiRatePct: 100, orders: 2 });
    expect(pageFigures({ received: 8, answered: 2, orders: null })).toEqual({ received: 8, aiAnswered: 2, aiRatePct: 25, orders: 0 });
  });
});

describe('Réseaux sociaux — list rules', () => {
  it('sort: the header asked, else the last message first', () => {
    expect(pageSort('-messages')).toEqual({ key: 'messages', desc: true });
    expect(pageSort('workspace')).toEqual({ key: 'workspace', desc: false });
    expect(pageSort(undefined)).toEqual({ key: 'lastMessageAt', desc: true });
    expect(pageSort('nope')).toEqual({ key: 'lastMessageAt', desc: true });
  });
  it('the search text is read as text, never as a pattern', () => {
    expect(likePattern(' amel ')).toBe('%amel%');
    expect(likePattern('50%_off\\')).toBe('%50\\%\\_off\\\\%');
    expect(likePattern('1029', 'prefix')).toBe('1029%');
  });
  it('a released page keeps its Meta identifier on the screen', () => {
    expect(publicExternalId('102944471#1766480000')).toBe('102944471');
    expect(publicExternalId('102944471')).toBe('102944471');
    expect(isReleased('102944471#1766480000')).toBe(true);
    expect(isReleased('102944471')).toBe(false);
  });
});

describe('Réseaux sociaux — link with Meta', () => {
  it('one bucket per hour of the day, empty hours at 0', () => {
    const b = hourBuckets([{ hour: 8, received: 420 }, { hour: 20, received: 1260 }]);
    expect(b).toHaveLength(24);
    expect(b[8]).toEqual({ hour: 8, received: 420 });
    expect(b[20]).toEqual({ hour: 20, received: 1260 });
    expect(b[0]).toEqual({ hour: 0, received: 0 });
  });
  it('kind of a delivery from its envelope', () => {
    expect(deliveryKind({ isMessage: true })).toBe('message');
    expect(deliveryKind({ isPostback: true })).toBe('postback');
    expect(deliveryKind({ isRead: true })).toBe('read');
    expect(deliveryKind({})).toBe('other');
  });
  it('an error text is one short line without identifiers or phone numbers', () => {
    expect(safeErrorText('Channel not found\n  for page 102944471123')).toBe('Channel not found for page …');
    expect(safeErrorText('sender +213 555 12 34 56 refused')).toBe('sender … refused');
    expect(safeErrorText('code 190')).toBe('code 190');
    expect(safeErrorText('x'.repeat(400))).toHaveLength(160);
  });
  it('errors that read the same are counted together, most frequent first', () => {
    const at = (h: number) => new Date(Date.UTC(2026, 11, 23, h));
    expect(
      groupErrors([
        { error: 'Channel not found for page 102944471123', count: 2, lastAt: at(9) },
        { error: 'Channel not found for page 884122100077', count: 3, lastAt: at(11) },
        { error: 'timeout', count: 4, lastAt: at(8) },
      ]),
    ).toEqual([
      { error: 'Channel not found for page …', count: 5, lastAt: at(11).toISOString() },
      { error: 'timeout', count: 4, lastAt: at(8).toISOString() },
    ]);
  });
});
