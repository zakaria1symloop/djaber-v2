// ADM-13 optimistic check (api-contract §1.8; fix 22/12, workflow case PFS-018): the save carries what the tab read — the
// `version` of a setting (0 = never saved), the `updatedAt` of an app version; a stale one answers `409 CONFLICT` with who
// saved meanwhile, when, and the value now stored.
import { AppVersionUpdateSchema, IncidentBannerSchema, MaintenanceSchema, SettingUpdateSchema } from '@djaber/shared';
import { conflict } from '../../../core/errors/app.exception';
import { isStaleRead, staleSave } from './platform-settings.service';

describe('stale save of a platform setting', () => {
  it('no reading sent ⇒ no check (scripts, older clients)', () => {
    expect(isStaleRead(undefined, 7)).toBe(false);
    expect(isStaleRead(undefined, 0)).toBe(false);
  });
  it('the reading is the stored version ⇒ the save passes', () => {
    expect(isStaleRead(7, 7)).toBe(false);
    expect(isStaleRead(0, 0)).toBe(false); // a setting never saved, read as version 0
  });
  it('anything else is stale: saved since by another member, or created since', () => {
    expect(isStaleRead(6, 7)).toBe(true);
    expect(isStaleRead(0, 1)).toBe(true);
    expect(isStaleRead(8, 7)).toBe(true);
  });
  it('app versions compare the instant they were read with the instant stored', () => {
    const stored = new Date('2026-12-22T13:29:30.527Z');
    expect(isStaleRead(Date.parse('2026-12-22T13:29:30.527Z'), stored.getTime())).toBe(false);
    expect(isStaleRead(Date.parse('2026-12-22T13:00:00.000Z'), stored.getTime())).toBe(true);
  });

  it('the 409 says who saved, when, and what is stored now', () => {
    const by = { id: 'u1', firstName: 'Karim', lastName: 'Benali', avatarUrl: null };
    const current = { key: 'limits', value: { maxDevices: 21 }, version: 8 };
    const e = conflict(staleSave({ by, at: new Date('2026-12-22T13:40:00.000Z') }, current));
    expect(e).toMatchObject({ code: 'CONFLICT' });
    expect(staleSave({ by, at: new Date('2026-12-22T13:40:00.000Z') }, current)).toEqual({ changedBy: by, changedAt: '2026-12-22T13:40:00.000Z', current });
    expect(staleSave(null, null)).toEqual({ changedBy: null, changedAt: null, current: null });
  });
});

describe('the writes of ADM-13 accept what the tab read', () => {
  it('settings, maintenance and incident banner: `version` (integer ≥ 0), optional', () => {
    expect(SettingUpdateSchema.safeParse({ value: {}, reason: 'Limite revue en comité', version: 3 }).success).toBe(true);
    expect(SettingUpdateSchema.safeParse({ value: {}, reason: 'Limite revue en comité' }).success).toBe(true);
    expect(SettingUpdateSchema.safeParse({ value: {}, version: -1 }).success).toBe(false);
    expect(SettingUpdateSchema.safeParse({ value: {}, version: 1.5 }).success).toBe(false);
    expect(MaintenanceSchema.safeParse({ enabled: false, version: 0 }).success).toBe(true);
    expect(IncidentBannerSchema.safeParse({ visible: false, version: 4 }).success).toBe(true);
    expect(IncidentBannerSchema.safeParse({ visible: false, version: '4' }).success).toBe(false);
  });
  it('app versions: `updatedAt` (instant), optional', () => {
    const body = { minVersion: '2.3.0', recommendedVersion: '2.4.0', latestVersion: '2.4.1', storeUrl: 'https://play.google.com/store/apps/details?id=ai.djaber', updateMessage: { fr: 'Mise à jour requise' } };
    expect(AppVersionUpdateSchema.safeParse(body).success).toBe(true);
    expect(AppVersionUpdateSchema.safeParse({ ...body, updatedAt: '2026-12-22T13:29:30.527Z' }).success).toBe(true);
    expect(AppVersionUpdateSchema.safeParse({ ...body, updatedAt: 'hier' }).success).toBe(false);
  });
});
