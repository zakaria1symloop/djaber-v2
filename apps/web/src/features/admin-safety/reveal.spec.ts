// Houssem open point 16 (UX-114): the handling panel of a report is brought into view when « Traiter » is used.
import { describe, expect, it } from 'vitest';
import { revealScrollTop } from './reveal';

describe('revealScrollTop (ADM-11 « Traiter »)', () => {
  // content area: starts 64 px under the top of the window, 800 px visible
  const area = { areaTop: 64, areaHeight: 800 };

  it('a panel under the fold (ten rows above it) is scrolled to 16 px under the top of the area', () => {
    // panel 1 100 px under the top edge of the area, nothing scrolled yet
    expect(revealScrollTop({ ...area, panelTop: 64 + 1100, scrollTop: 0 })).toBe(1084);
    // already scrolled by 300: the target is the same place of the document
    expect(revealScrollTop({ ...area, panelTop: 64 + 800, scrollTop: 300 })).toBe(1084);
  });

  it('a panel that starts in the lower half of the visible area is brought up too (its decisions would be cut)', () => {
    expect(revealScrollTop({ ...area, panelTop: 64 + 401, scrollTop: 0 })).toBe(385);
  });

  it('a panel that already starts in the upper half is left where it is', () => {
    expect(revealScrollTop({ ...area, panelTop: 64, scrollTop: 0 })).toBeNull();
    expect(revealScrollTop({ ...area, panelTop: 64 + 400, scrollTop: 120 })).toBeNull();
  });

  it('a panel scrolled past (above the visible area) is brought back down', () => {
    expect(revealScrollTop({ ...area, panelTop: 64 - 500, scrollTop: 1400 })).toBe(884);
  });

  it('never asks for a negative position, and the gap can be set', () => {
    expect(revealScrollTop({ ...area, panelTop: 64 - 5, scrollTop: 10 })).toBe(0);
    expect(revealScrollTop({ ...area, panelTop: 64 + 1000, scrollTop: 0, gap: 0 })).toBe(1000);
  });
});
