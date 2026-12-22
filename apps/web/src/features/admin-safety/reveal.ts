// Houssem open point 16 (UX-114 of 29/11): « Traiter » on a report row — the eye, the row, the row menu — visibly opens
// the handling panel. The panel sits under the list (Figma ADM-11), below the fold as soon as the list holds a few rows:
// it is brought into view inside the scrolling content area and takes the keyboard focus. `?sheet=` stays in the address.

export type RevealGeometry = {
  /** top edge of the panel and of the scrolling area, in viewport pixels (`getBoundingClientRect().top`) */
  panelTop: number;
  areaTop: number;
  /** current scroll position and visible height of the scrolling area */
  scrollTop: number;
  areaHeight: number;
  /** pixels left above the panel once scrolled */
  gap?: number;
};

/**
 * Where the scrolling area must go for the panel to start `gap` px under its top edge — null when the panel already
 * starts in the upper half of what is visible (nothing to scroll: the focus alone shows it).
 */
export function revealScrollTop(g: RevealGeometry): number | null {
  const offset = g.panelTop - g.areaTop;
  if (offset >= 0 && offset <= g.areaHeight * 0.5) return null;
  return Math.max(0, Math.round(g.scrollTop + offset - (g.gap ?? 16)));
}

/** Scrolls the content area (never the whole window) to the panel, then gives it the focus without a second jump. */
export function revealPanel(el: HTMLElement | null): void {
  if (!el) return;
  const smooth = typeof window !== 'undefined' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const area = el.closest('main');
  if (area) {
    const top = revealScrollTop({ panelTop: el.getBoundingClientRect().top, areaTop: area.getBoundingClientRect().top, scrollTop: area.scrollTop, areaHeight: area.clientHeight });
    if (top !== null) area.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' });
  } else {
    el.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'auto' });
  }
  el.focus({ preventScroll: true });
}
