import { MESSAGES } from '@djaber/shared';
import { describe, expect, it } from 'vitest';
import { ACTIONS, LAST_STEP, LINES, SCENES, STEPS, nextPosition, sheetAt } from './scenes';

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

  it('the order exists only after the customer said yes: +1 order, +1 to confirm, −1 in stock', () => {
    for (const scene of SCENES) {
      for (let i = 0; i < LAST_STEP; i++) expect(sheetAt(scene, i)).toMatchObject({ ordered: false, today: scene.today, toConfirm: scene.toConfirm, stock: scene.stock });
      expect(sheetAt(scene, LAST_STEP)).toEqual({ product: true, customer: true, delivery: true, total: scene.item + scene.delivery, ordered: true, today: scene.today + 1, toConfirm: scene.toConfirm + 1, stock: scene.stock - 1 });
    }
  });

  it('the sheet never shows a value before the chat gave it', () => {
    const line = (id: string) => LINES.findIndex((l) => l.id === id) + 1;
    STEPS.forEach((st, i) => {
      const d = sheetAt(SCENES[0]!, i);
      if (d.product) expect(st.visible).toBeGreaterThanOrEqual(line('m1'));
      if (d.customer) expect(st.visible).toBeGreaterThanOrEqual(line('m3'));
      if (d.delivery || d.total !== null) expect(st.visible).toBeGreaterThanOrEqual(line('recap'));
    });
    expect(ACTIONS.map((x) => x.at)).toEqual([...ACTIONS.map((x) => x.at)].sort((x, y) => x - y));
  });

  it('chat, actions and sheet tell the same prices, phone and order number, in every language', () => {
    const digits = (s: string) => s.replace(/\D/g, '');
    for (const locale of ['fr', 'ar', 'en'] as const) {
      const m = MESSAGES[locale] as Record<string, string>;
      for (const { id, item, delivery, number, phone, stock } of SCENES) {
        const chat = (k: string) => m[`public.hero.scene.${id}.${k}`]!;
        expect(digits(chat('recap.itemPrice'))).toBe(String(item));
        expect(digits(chat('recap.deliveryPrice'))).toBe(String(delivery));
        expect(digits(chat('recap.totalPrice'))).toBe(String(item + delivery));
        expect(chat('m3')).toContain(phone.slice(0, 4));
        expect(chat('m6')).toContain(number);
        expect(digits(m[`public.hero.act.stock.${id}`]!)).toBe(`${item}${stock}`);
        expect(digits(m[`public.hero.act.recap.${id}`]!)).toBe(`${delivery}${item + delivery}`);
      }
    }
  });

  it('Arabic lines keep « 4 500 » and the phone in reading order (numbers with spaces are isolated left to right)', () => {
    for (const locale of ['fr', 'ar', 'en'] as const) {
      const lines = Object.entries(MESSAGES[locale] as Record<string, string>).filter(([k]) => k.startsWith('public.hero.scene.fashion.') || (locale === 'ar' && k.startsWith('public.hero.act.')));
      expect(lines.length).toBeGreaterThan(10);
      for (const [k, v] of lines) expect(v.replace(/\u2066[^\u2069]*\u2069/g, ''), k).not.toMatch(/\d[\s\u00a0]+[\d•]/);
    }
  });
});
