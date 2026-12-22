// Two rows of the design system the platform admin screens use (tester points of 22/12):
//   · `Switch` keeps its size next to a long sentence (ADM-13 « Validation des produits »: the track was squeezed);
//   · `ReadinessRow`: a failing check reads as failing as a whole — the sentence takes the error token of the ✕ (ADM-07).
import { IncidentEntry, ReadinessRow, Switch } from '@djaber/ui';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

// the unit tests compile JSX with the classic runtime (node environment)
(globalThis as { React?: unknown }).React = React;

const classOf = (html: string, tag: string, nth = 0) => (html.match(new RegExp(`<${tag}[^>]*class="([^"]*)"`, 'g')) ?? []).map((m) => /class="([^"]*)"/.exec(m)![1]!.split(/\s+/))[nth] ?? [];

describe('Switch', () => {
  it.each([true, false])('checked=%s: the track is 40 × 24 and never shrinks in a flex row', (checked) => {
    const html = renderToStaticMarkup(<Switch checked={checked} onCheckedChange={() => undefined} label="Validation des produits" />);
    const cls = classOf(html, 'button');
    expect(cls).toEqual(expect.arrayContaining(['h-6', 'w-10', 'shrink-0']));
    expect(html).toContain('role="switch"');
    expect(html).toContain(`aria-checked="${checked}"`);
  });
});

describe('ReadinessRow', () => {
  const row = (state: 'ok' | 'warning' | 'missing') => renderToStaticMarkup(<ReadinessRow state={state} name="locales">Langues incomplètes : AR</ReadinessRow>);
  it('a failing line: the mark AND the sentence carry the error token', () => {
    const html = row('missing');
    expect(html).toContain('data-state="missing"');
    const [mark, sentence] = [classOf(html, 'span', 0), classOf(html, 'span', 1)];
    expect(mark).toContain('text-accent-alert');
    expect(sentence).toContain('text-accent-alert');
  });
  it.each(['ok', 'warning'] as const)('a %s line keeps the default text colour', (state) => {
    const html = row(state);
    expect(classOf(html, 'span', 1)).not.toContain('text-accent-alert');
    expect(classOf(html, 'span', 0)).toContain(state === 'ok' ? 'text-accent-money' : 'text-accent-starred');
  });
});

describe('IncidentEntry (public status history, OPS-05 — fix 22/12)', () => {
  const entry = (note?: string | null) => renderToStaticMarkup(<IncidentEntry open={false} meta="22 DÉC. 14:39 → 14:39 — RÉSOLU" title="Notifications ralenties" details="Résolu 14:39 : Incident résolu." note={note} />);
  it('the post-mortem is written under the updates, in its own direction, line breaks kept', () => {
    const html = entry('Cause : file saturée.\nCorrectif appliqué.');
    expect(html).toContain('data-testid="incident-note"');
    expect(html).toMatch(/<p dir="auto"[^>]*data-testid="incident-note"/);
    expect(html).toContain('Cause : file saturée.\nCorrectif appliqué.');
    const cls = /<p dir="auto"[^>]*class="([^"]*)"/.exec(html)![1]!.split(/\s+/);
    expect(cls).toEqual(expect.arrayContaining(['whitespace-pre-line', 'text-start']));
    expect(cls).not.toContain('ts-label-micro'); // never printed in capitals like the update line
  });
  it('an Arabic post-mortem keeps the same markup (the browser gives it its direction)', () => {
    expect(entry('السبب: امتلاء الطابور')).toMatch(/<p dir="auto"[^>]*>السبب: امتلاء الطابور<\/p>/);
  });
  it.each([undefined, null, ''])('no post-mortem (%s) ⇒ no empty paragraph', (note) => {
    expect(entry(note)).not.toContain('incident-note');
  });
});
