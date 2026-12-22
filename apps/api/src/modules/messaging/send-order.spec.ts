import { awaitedIds, waitForOf } from './outbound-send.service';

// Workflow AIC-012 / AIC-013 (17/12): the text of a reply, its product cards, its galleries and the welcome message are separate send
// jobs that ran side by side — the card reached the customer before its text in 4 answers of 32. A stored message now names the
// messages it follows (`payload.waitFor`); its send job is put back while one of them is still on its way to Meta.
describe('waitFor — a message is sent after the ones stored before it', () => {
  const now = Date.parse('2026-12-21T10:00:00Z');
  const at = (msAgo: number) => new Date(now - msAgo);

  it('waitForOf: the ids of the messages stored before; none ⇒ no key at all in the payload', () => {
    expect(waitForOf(['welcome-id', 'reply-id'])).toEqual({ waitFor: ['welcome-id', 'reply-id'] });
    expect(waitForOf([null, undefined, '', 'reply-id'])).toEqual({ waitFor: ['reply-id'] });
    expect(waitForOf([])).toEqual({});
    expect(waitForOf([null, undefined])).toEqual({});
  });

  it('awaitedIds: the cards of a reply wait for its text, a gallery for the text and the cards', () => {
    expect(awaitedIds({ cards: [{ productId: 'p1' }], locale: 'fr', waitFor: ['reply-id'] }, at(50), now)).toEqual(['reply-id']);
    expect(awaitedIds({ cards: [], gallery: true, waitFor: ['welcome-id', 'reply-id', 'cards-id'] }, at(900), now)).toEqual(['welcome-id', 'reply-id', 'cards-id']);
  });

  it('awaitedIds: a message with no `waitFor` (a member’s reply, a system text) waits for nothing', () => {
    expect(awaitedIds(null, at(10), now)).toEqual([]);
    expect(awaitedIds({ templateKey: 'welcome' }, at(10), now)).toEqual([]);
    expect(awaitedIds({ waitFor: [] }, at(10), now)).toEqual([]);
    expect(awaitedIds({ waitFor: 'reply-id' }, at(10), now)).toEqual([]);
    expect(awaitedIds({ waitFor: [42, null, '', 'reply-id'] }, at(10), now)).toEqual(['reply-id']);
  });

  it('awaitedIds: never longer than 2 minutes — a send stuck in retries does not hold the cards for ever', () => {
    expect(awaitedIds({ waitFor: ['reply-id'] }, at(119_000), now)).toEqual(['reply-id']);
    expect(awaitedIds({ waitFor: ['reply-id'] }, at(120_000), now)).toEqual([]);
    expect(awaitedIds({ waitFor: ['reply-id'] }, at(600_000), now)).toEqual([]);
  });
});
