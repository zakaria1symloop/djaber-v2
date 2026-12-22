// QA 21/12, point 9: « Tester les clés » said nothing about a provider that has no key.
import { describe, expect, it } from 'vitest';
import { keyTestPlan } from './key-test';

const p = (key: 'openai' | 'anthropic' | 'google' | 'groq', keyHint: string | null, isActive = true) => ({ key, displayName: key.toUpperCase(), keyHint, isActive });

describe('keyTestPlan', () => {
  it('tests every provider that has a key, switched on or not', () => {
    const plan = keyTestPlan([p('anthropic', 'sk-ant-…abcd'), p('groq', 'gsk…wxyz', false)]);
    expect(plan.tested.map((x) => x.key)).toEqual(['anthropic', 'groq']);
    expect(plan.skipped).toEqual([]);
  });

  it('names every provider without a key, with the reason — none is left out', () => {
    const all = [p('anthropic', 'sk-ant-…abcd'), p('openai', null), p('google', null, false)];
    const plan = keyTestPlan(all);
    expect(plan.tested.map((x) => x.key)).toEqual(['anthropic']);
    expect(plan.skipped).toEqual([
      { key: 'openai', name: 'OPENAI', reason: 'no_key' },
      { key: 'google', name: 'GOOGLE', reason: 'no_key_off' },
    ]);
    expect(plan.tested.length + plan.skipped.length).toBe(all.length);
  });

  it('no provider has a key ⇒ nothing is tested and all are named', () => {
    const plan = keyTestPlan([p('openai', null), p('groq', null, false)]);
    expect(plan.tested).toEqual([]);
    expect(plan.skipped.map((s) => s.reason)).toEqual(['no_key', 'no_key_off']);
  });
});
