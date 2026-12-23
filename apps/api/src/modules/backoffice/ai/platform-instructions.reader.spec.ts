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
    for (let i = 0; i < 50; i++) expect(await readPlatformInstructions()).toBe('Reste poli.');
    expect(findUnique).toHaveBeenCalledTimes(1);
    expect(findUnique).toHaveBeenCalledWith({ where: { key: 'ai_instructions' }, select: { value: true } });
    jest.advanceTimersByTime(PLATFORM_INSTRUCTIONS_TTL_MS + 1);
    findUnique.mockResolvedValue({ value: { text: 'Nouvelle consigne.' } });
    expect(await readPlatformInstructions()).toBe('Nouvelle consigne.');
    expect(findUnique).toHaveBeenCalledTimes(2);
  });

  it('a save in this process is read at once (cache dropped)', async () => {
    findUnique.mockResolvedValue({ value: { text: 'v1' } });
    expect(await readPlatformInstructions()).toBe('v1');
    findUnique.mockResolvedValue({ value: { text: 'v2' } });
    resetPlatformInstructionsCache();
    expect(await readPlatformInstructions()).toBe('v2');
  });

  it('no row, an empty text: nothing is added to the turn', async () => {
    findUnique.mockResolvedValue(null);
    expect(await readPlatformInstructions()).toBe('');
    expect(await platformInstructionsOfTurn()).toEqual({});
    resetPlatformInstructionsCache();
    findUnique.mockResolvedValue({ value: { text: '   ' } });
    expect(await platformInstructionsOfTurn()).toEqual({});
  });

  it('a text: the turn carries it', async () => {
    findUnique.mockResolvedValue({ value: { text: 'Reste poli.' } });
    expect(await platformInstructionsOfTurn()).toEqual({ platformInstructions: 'Reste poli.' });
  });

  it('a failed read keeps the last known text and never throws', async () => {
    findUnique.mockResolvedValue({ value: { text: 'Reste poli.' } });
    expect(await readPlatformInstructions()).toBe('Reste poli.');
    jest.advanceTimersByTime(PLATFORM_INSTRUCTIONS_TTL_MS + 1);
    findUnique.mockRejectedValue(new Error('db down'));
    expect(await readPlatformInstructions()).toBe('Reste poli.');
    resetPlatformInstructionsCache();
    expect(await readPlatformInstructions()).toBe('');
  });
});
