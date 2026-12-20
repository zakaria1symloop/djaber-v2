// ADM-08 — what readers see of a published CMS entry: « Enregistrer le brouillon » changes the locale rows only, the last
// published text keeps being served until the next publication. A row still `published` is the live text itself; a row
// changed since (draft / emptied) is read from the snapshot of the current version.
import type { CmsEntryLocale, Locale } from '@djaber/db';

export type LiveText = { locale: Locale; title: string; body: string };
type Entry = { currentVersion: number; locales: Pick<CmsEntryLocale, 'locale' | 'title' | 'body' | 'status'>[]; versions: { version: number; snapshot?: unknown }[] };

/** Texts of a version snapshot: admin format `{ locales: [{ locale, title, body }] }` or seed format `{ title: { fr… }, body: { fr… } }`. */
export const snapshotTexts = (snapshot: unknown): LiveText[] => {
  const s = (snapshot ?? {}) as { locales?: LiveText[]; title?: Record<string, string>; body?: Record<string, string> };
  if (Array.isArray(s.locales)) return s.locales.map((l) => ({ locale: l.locale, title: l.title ?? '', body: l.body ?? '' }));
  if (s.title && typeof s.title === 'object' && s.body && typeof s.body === 'object') return Object.keys(s.body).map((k) => ({ locale: k as Locale, title: s.title![k] ?? '', body: s.body![k] ?? '' }));
  return [];
};

/** The live text of every locale of a published entry (the locales without one are left out). */
export const liveTexts = (e: Entry): LiveText[] => {
  const snapshot = snapshotTexts(e.versions.find((v) => v.version === e.currentVersion)?.snapshot);
  const rows = e.locales.filter((l) => l.status === 'published').map((l) => ({ locale: l.locale, title: l.title, body: l.body }));
  return [...rows, ...snapshot.filter((x) => x.title.trim() && x.body.trim() && !rows.some((r) => r.locale === x.locale))];
};
