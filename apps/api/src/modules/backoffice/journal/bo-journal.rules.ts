// Pure rules of the « Journal » area (docs/specs/15-back-office-v3.md §5.9) — unit-tested in `bo-journal.rules.spec.ts`.

/**
 * The options of the « Objet » filter: one per kind of record found in the journal, named by `word` (the reader's
 * language) and sorted by that name. Two kinds that read the same keep both entries (their values differ).
 */
export const journalEntityOptions = (entities: readonly string[], word: (entity: string) => string, locale: string): { value: string; label: string }[] =>
  [...new Set(entities.filter((e) => e.trim()))]
    .map((value) => ({ value, label: word(value) }))
    .sort((a, b) => a.label.localeCompare(b.label, locale) || a.value.localeCompare(b.value));
