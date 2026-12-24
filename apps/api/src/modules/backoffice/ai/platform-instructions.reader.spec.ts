// The cached reader of the general instructions: one query per `PLATFORM_INSTRUCTIONS_TTL_MS` and per process, never one
// per message; a failed read never blocks an answer to a customer.
const findUnique = jest.fn();
jest.mock('@djaber/db', () => ({
  prisma: { platformSetting: { findUnique: (...a: unknown[]) => findUnique(...a) } },
  TenantContext: { runSystem: <T>(fn: () => Promise<T>) => fn() },
}));

import { PLATFORM_INSTRUCTIONS_TTL_MS, platformInstructionsOfTurn, readPlatformInstructions, resetPlatformInstructionsCache } from './platform-instructions';

describe('readPlatformInstructions', () => {
  beforeEach(() => {
    findUnique.mockReset();
    resetPlatformInstructionsCache();
    jest.useFakeTimers().setSystemTime(new Date('2026-12-23T10:00:00Z'));
  });
  afterEach(() => jest.useRealTimers());

  it('reads the setting once for many messages, then again when the cache expired', async () => {
    findUnique.mockResolvedValue({ value: { text: ' Reste poli. \r\n' } });
    for (let i = 0; i < 50; i++) expect(await readPlatformInstructions()).toEqual({ rules: null, extra: 'Reste poli.' });
    expect(findUnique).toHaveBeenCalledTimes(1);
    expect(findUnique).toHaveBeenCalledWith({ where: { key: 'ai_instructions' }, select: { value: true } });
    jest.advanceTimersByTime(PLATFORM_INSTRUCTIONS_TTL_MS + 1);
    findUnique.mockResolvedValue({ value: { text: 'Nouvelle consigne.' } });
    expect(await readPlatformInstructions()).toEqual({ rules: null, extra: 'Nouvelle consigne.' });
    expect(findUnique).toHaveBeenCalledTimes(2);
  });

  it('a save in this process is read at once (cache dropped)', async () => {
    findUnique.mockResolvedValue({ value: { text: 'v1', mode: 'full' } });
    expect(await readPlatformInstructions()).toEqual({ rules: 'v1', extra: '' });
    findUnique.mockResolvedValue({ value: { text: 'v2', mode: 'full' } });
    resetPlatformInstructionsCache();
    expect(await readPlatformInstructions()).toEqual({ rules: 'v2', extra: '' });
  });

  it('no row, an empty text: nothing is added to the turn', async () => {
    findUnique.mockResolvedValue(null);
    expect(await readPlatformInstructions()).toEqual({ rules: null, extra: '' });
    expect(await platformInstructionsOfTurn()).toEqual({});
    resetPlatformInstructionsCache();
    findUnique.mockResolvedValue({ value: { text: '   ' } });
    expect(await platformInstructionsOfTurn()).toEqual({});
  });

  it('a text saved before 24/12 (extra block): the turn carries it', async () => {
    findUnique.mockResolvedValue({ value: { text: 'Reste poli.' } });
    expect(await platformInstructionsOfTurn()).toEqual({ platformInstructions: 'Reste poli.' });
  });

  it('a text that replaces the conversation rules: the turn carries it — even erased; the original text saved as it is adds nothing', async () => {
    findUnique.mockResolvedValue({ value: { text: 'Be brief.', mode: 'full' } });
    expect(await platformInstructionsOfTurn()).toEqual({ generalRules: 'Be brief.' });
    resetPlatformInstructionsCache();
    findUnique.mockResolvedValue({ value: { text: '', mode: 'full' } });
    expect(await platformInstructionsOfTurn()).toEqual({ generalRules: '' });
    resetPlatformInstructionsCache();
    const { DEFAULT_GENERAL_RULES } = jest.requireActual('../../ai/prompt/sections/identity');
    findUnique.mockResolvedValue({ value: { text: DEFAULT_GENERAL_RULES, mode: 'full' } });
    expect(await platformInstructionsOfTurn()).toEqual({});
  });

  it('a failed read keeps the last known text and never throws', async () => {
    findUnique.mockResolvedValue({ value: { text: 'Reste poli.' } });
    expect(await readPlatformInstructions()).toEqual({ rules: null, extra: 'Reste poli.' });
    jest.advanceTimersByTime(PLATFORM_INSTRUCTIONS_TTL_MS + 1);
    findUnique.mockRejectedValue(new Error('db down'));
    expect(await readPlatformInstructions()).toEqual({ rules: null, extra: 'Reste poli.' });
    resetPlatformInstructionsCache();
    expect(await readPlatformInstructions()).toEqual({ rules: null, extra: '' });
  });
});
