import { MESSAGES } from '@djaber/shared';
import { describe, expect, it } from 'vitest';
import { LAST_STEP, LINES, PAST_ORDERS, SCENES, STEPS, dashboardAt, nextPosition } from './scenes';

describe('vitrine hero scenes (15-vitrine §2)', () => {
  it('plays every step, then the next scene, and loops', () => {
    let p = { scene: 0, step: 0 };
    const seen: string[] = [];
    for (let i = 0; i < SCENES.length * STEPS.length; i++) {
      seen.push(`${p.scene}.${p.step}`);
      p = nextPosition(p);
    }
    expect(new Set(seen).size).toBe(SCENES.length * STEPS.length);
    expect(p).toEqual({ scene: 0, step: 0 });
  });

  it('never hides a message once shown, and the AI only types before its own line', () => {
    for (let i = 1; i < STEPS.length; i++) expect(STEPS[i]!.visible).toBeGreaterThanOrEqual(STEPS[i - 1]!.visible);
    for (const s of STEPS.filter((x) => x.typing)) expect(LINES[s.visible]!.from).toBe('ai');
    expect(STEPS[LAST_STEP]!.visible).toBe(LINES.length);
  });

  it('the order reaches the dashboard only with the last line: +1 order, +1 to confirm, −1 in stock', () => {
    for (const scene of SCENES) {
      for (const s of STEPS.slice(0, -1)) expect(dashboardAt(scene, s)).toMatchObject({ today: scene.today, stock: scene.stock, orders: PAST_ORDERS });
      expect(dashboardAt(scene, STEPS[LAST_STEP]!)).toEqual({ today: scene.today + 1, toConfirm: scene.toConfirm + 1, stock: scene.stock - 1, orders: [scene.order, ...PAST_ORDERS] });
      expect(scene.order.status).toBe('new');
    }
  });

  it('the recap adds up and matches the order of the dashboard, in every language', () => {
    const amount = (s: string) => Number(s.replace(/\D/g, ''));
    for (const locale of ['fr', 'ar', 'en'] as const) {
      const m = MESSAGES[locale] as Record<string, string>;
      for (const { id, order } of SCENES) {
        const price = (k: string) => amount(m[`public.hero.scene.${id}.recap.${k}`]!);
        expect(price('itemPrice') + price('deliveryPrice')).toBe(price('totalPrice'));
        expect(price('totalPrice')).toBe(order.total);
        expect(m[`public.hero.scene.${id}.m6`]).toContain(order.number);
      }
    }
  });

  it('Arabic lines keep « 4 500 » and the phone in reading order (numbers with spaces are isolated left to right)', () => {
    for (const locale of ['fr', 'ar', 'en'] as const) {
      const lines = Object.entries(MESSAGES[locale] as Record<string, string>).filter(([k]) => k.startsWith('public.hero.scene.fashion.'));
      expect(lines.length).toBeGreaterThan(10);
      for (const [k, v] of lines) expect(v.replace(/\u2066[^\u2069]*\u2069/g, ''), k).not.toMatch(/\d[\s\u00a0]+[\d•]/);
    }
  });
});
