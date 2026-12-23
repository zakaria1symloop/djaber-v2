// Platform settings (ADM-13) — rules the admin forms and the API share (tester points of 22/12):
//   · a version of the mobile app is written « x.y.z » (03 PFS-01, 04 §15, 14 MOB-R01);
//   · a text in the three languages stops at `ADMIN_TEXT_MAX.localized` in each language.
import { describe, expect, it } from 'vitest';
import { ADMIN_TEXT_MAX, APP_VERSION_RE, AppVersionUpdateSchema, FLAG_KEY, IncidentBannerSchema, IncidentResolveSchema, MaintenanceSchema, OpsLocalizedTextSchema, isAppVersion } from './admin-ops';

const body = (patch: Record<string, unknown> = {}) => ({ minVersion: '2.1.0', recommendedVersion: '2.3.0', latestVersion: '2.3.1', storeUrl: 'https://play.google.com/store/apps/details?id=dz.djaber', updateMessage: { fr: 'Mettez à jour Djaber.' }, ...patch });
const fieldsOf = (input: unknown) => {
  const r = AppVersionUpdateSchema.safeParse(input);
  return r.success ? {} : Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), i.message]));
};

describe('app version numbers (PFS-01)', () => {
  it('« x.y.z »: exactly three numbers', () => {
    for (const ok of ['2.3.1', '0.0.1', '10.20.300', ' 2.3.1 ']) expect(isAppVersion(ok), ok).toBe(true);
    for (const bad of ['1.2', '1.2.3.4', 'abc', 'v1.2.3', '1.2.x', '1..2', '1.2.3-beta', '1.2.3+4', '1,2,3', '2', '', ' ']) expect(isAppVersion(bad), `« ${bad} »`).toBe(false);
    expect(APP_VERSION_RE.test('2.3.1')).toBe(true);
  });

  it('the schema of `PUT /admin/app-versions/:platform` refuses any other form, on the field, with its own message', () => {
    expect(AppVersionUpdateSchema.safeParse(body()).success).toBe(true);
    expect(AppVersionUpdateSchema.parse(body({ minVersion: ' 2.1.0 ' })).minVersion).toBe('2.1.0');
    for (const bad of ['1.2', '1.2.3.4', 'abc', 'v1.2.3']) {
      expect(fieldsOf(body({ minVersion: bad })), bad).toEqual({ minVersion: 'validation.appVersion' });
      expect(fieldsOf(body({ recommendedVersion: bad })), bad).toEqual({ recommendedVersion: 'validation.appVersion' });
      expect(fieldsOf(body({ latestVersion: bad })), bad).toEqual({ latestVersion: 'validation.appVersion' });
    }
  });
});

describe('texts in the three languages (maintenance, incident banner, update message)', () => {
  const max = ADMIN_TEXT_MAX.localized;
  it('the maximum is 2 000 characters per language, the one the fields carry', () => {
    expect(max).toBe(2000);
    expect(OpsLocalizedTextSchema.safeParse({ fr: 'a'.repeat(max), ar: 'ب'.repeat(max), en: 'c'.repeat(max) }).success).toBe(true);
    for (const l of ['fr', 'ar', 'en'] as const) {
      const r = OpsLocalizedTextSchema.safeParse({ fr: 'Texte', [l]: 'x'.repeat(max + 1) });
      expect(r.success, l).toBe(false);
      if (!r.success) expect(r.error.issues.map((i) => [i.path.join('.'), i.message])).toEqual([[l, 'validation.length']]);
    }
  });

  it('the same maximum on the three texts of the settings page', () => {
    const long = { fr: 'x'.repeat(max + 1) };
    expect(IncidentBannerSchema.safeParse({ visible: true, text: long }).success).toBe(false);
    expect(IncidentBannerSchema.safeParse({ visible: true, text: { fr: 'x'.repeat(max) } }).success).toBe(true);
    expect(MaintenanceSchema.safeParse({ enabled: true, text: long }).success).toBe(false);
    expect(MaintenanceSchema.safeParse({ enabled: true, text: { fr: 'x'.repeat(max) } }).success).toBe(true);
    expect(fieldsOf(body({ updateMessage: long }))).toEqual({ 'updateMessage.fr': 'validation.length' });
  });

  it('same family: the post-mortem of an incident and the key of a flag carry their maximum too', () => {
    expect(ADMIN_TEXT_MAX.postMortem).toBe(10_000);
    expect(IncidentResolveSchema.safeParse({ postMortem: 'x'.repeat(ADMIN_TEXT_MAX.postMortem) }).success).toBe(true);
    expect(IncidentResolveSchema.safeParse({ postMortem: 'x'.repeat(ADMIN_TEXT_MAX.postMortem + 1) }).success).toBe(false);
    expect(ADMIN_TEXT_MAX.flagKey).toBe(60);
    expect(FLAG_KEY.safeParse('a'.repeat(ADMIN_TEXT_MAX.flagKey)).success).toBe(true);
    expect(FLAG_KEY.safeParse('a'.repeat(ADMIN_TEXT_MAX.flagKey + 1)).success).toBe(false);
  });
});
