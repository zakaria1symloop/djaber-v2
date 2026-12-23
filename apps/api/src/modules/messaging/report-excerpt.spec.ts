// 04 §13 « Report extract = 10 messages around the reported one » (run of 22/12, SAF-007).
import { EXCERPT_AFTER_MAX, EXCERPT_MAX, excerptWindow } from './report-excerpt';

const n = (count: number, from = 1) => Array.from({ length: count }, (_, i) => from + i);
/** What the service reads: `before` newest first (at most 10), `after` oldest first (at most 4). */
const read = (all: number[], pivot: number | null) => {
  const before = (pivot === null ? all : all.filter((x) => x <= pivot)).slice(-EXCERPT_MAX).reverse();
  const after = pivot === null ? [] : all.filter((x) => x > pivot).slice(0, EXCERPT_AFTER_MAX);
  return excerptWindow(before, after);
};

describe('excerptWindow', () => {
  it('a reported conversation carries its 10 last messages, oldest first', () => {
    expect(read(n(12), null)).toEqual(n(10, 3));
    expect(read(n(40), null)).toEqual(n(10, 31));
  });
  it('a short conversation carries all it has', () => {
    expect(read(n(3), null)).toEqual([1, 2, 3]);
    expect(read([], null)).toEqual([]);
  });
  it('a reported message in the middle: the 4 that followed and the 6 up to it', () => {
    expect(read(n(30), 15)).toEqual(n(10, 10));
  });
  it('the last message reported: nothing follows, so the 10 up to it', () => {
    expect(read(n(30), 30)).toEqual(n(10, 21));
  });
  it('one message follows: 9 up to the reported one and that one', () => {
    expect(read(n(30), 29)).toEqual(n(10, 21));
  });
  it('the first message reported: itself and the 4 that followed', () => {
    expect(read(n(30), 1)).toEqual([1, 2, 3, 4, 5]);
  });
  it('never more than 10, whatever is handed over', () => {
    expect(excerptWindow(n(25).reverse(), n(9, 26))).toHaveLength(10);
  });
});
