// Vitrine, delivery section: the departures board (15-vitrine §4).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultFeeFor } from '../../../../../../packages/db/src/defaults';
import { LINES, ORDERS, SIZE, STATES, TICKS, WILAYAS, boardAt, boardName, fill, total, turns, visitorState } from './board';

describe('vitrine section 2: the departures board (15-vitrine §4)', () => {
  it('has the 69 wilayas of the platform, with the default prices of a new shop', () => {
    const seed = JSON.parse(readFileSync(resolve(__dirname, '../../../../../../packages/db/seeds/data/wilayas.json'), 'utf8')) as { id: number; nameFr: string; nameAr: string }[];
    expect(WILAYAS).toEqual(seed.map((w) => [w.id, w.nameFr, w.nameAr, defaultFeeFor(w.id).home]));
    expect(WILAYAS).toHaveLength(69);
  });

  it('writes every name on its line', () => {
    for (const [id] of WILAYAS) expect(boardName(id).length, boardName(id)).toBeLessThanOrEqual(SIZE.name);
    expect(boardName(6)).toBe('BÉJAÏA');
    expect(fill('ORAN', 6)).toEqual(['O', 'R', 'A', 'N', ' ', ' ']);
    expect(fill('600', 5, true).join('')).toBe('  600');
  });

  it('writes the title on its lines', () => {
    for (const locale of ['fr', 'en']) {
      const texts = JSON.parse(readFileSync(resolve(__dirname, `../../../../../../packages/shared/src/i18n/messages/web-public.${locale}.json`), 'utf8')) as Record<string, string>;
      const title = (key: string) => texts[`public.vitrine.delivery.title${key}`]!;
      for (const [key, cells] of [['.wide', 20], ['.narrow', 14]] as const) {
        for (const line of title(key).split('|')) expect(line.length, line).toBeLessThanOrEqual(cells);
        expect(title(key).replaceAll('|', ' ')).toBe(title(''));
      }
    }
  });

  it('changes one line at a time, one step at a time, and comes back to its start', () => {
    for (let t = 0; t < TICKS; t++) {
      const a = boardAt(t).lines;
      const b = boardAt(t + 1).lines;
      const moved = a.map((_, i) => i).filter((i) => a[i]!.state !== b[i]!.state || a[i]!.wilaya !== b[i]!.wilaya);
      expect(moved).toHaveLength(1);
      const [from, to] = [a[moved[0]!]!, b[moved[0]!]!].map((l) => STATES.indexOf(l.state === 'stuck' ? 'transit' : l.state));
      expect(to).toBe((from! + 1) % STATES.length);
      // two lines never show the same wilaya
      expect(new Set(b.map((l) => l.wilaya)).size).toBe(LINES);
    }
    expect(boardAt(TICKS).lines).toEqual(boardAt(0).lines);
  });

  it('counts the money only when an order is delivered', () => {
    for (let t = 0; t < TICKS; t++) {
      const [a, b] = [boardAt(t), boardAt(t + 1)];
      const delivered = b.lines.find((l, i) => l.state === 'delivered' && a.lines[i]!.state !== 'delivered');
      expect(b.collected - a.collected).toBe(delivered?.total ?? 0);
    }
    expect(total(11, 6200)).toBe(7600);
  });

  it('shows one parcel without movement', () => {
    expect(ORDERS.filter((o) => o.stuck)).toHaveLength(1);
    expect(Array.from({ length: TICKS }, (_, t) => boardAt(t).lines).some((l) => l.some((x) => x.state === 'stuck'))).toBe(true);
  });

  it('follows the order of the visitor up to the door, then takes it off the board', () => {
    const states = Array.from({ length: 30 }, (_, t) => visitorState(t));
    expect([...new Set(states)]).toEqual([...STATES, null]);
  });

  it('turns a flap through the signs before the right one', () => {
    expect(turns('D', 3)).toEqual(['A', 'B', 'C', 'D']);
    expect(turns('É', 1)).toEqual(['D', 'É']);
    expect(turns('2', 2)).toEqual(['0', '1', '2']);
    expect(turns(' ', 1)).toEqual(['Z', ' ']);
  });
});
