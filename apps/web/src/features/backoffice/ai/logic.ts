// Pure rules of the « IA » screen (docs/specs/15-back-office-v3.md §5.6): the editor of the general instructions, the
// words of a figure (rate, delay, cost of one call), the grouped tables and the lists read as a whole array.
import type { AgentPresetAdminDto, AiRouteDto, BoAiInstructionsVersionDto } from '@djaber/shared';
import type { ApiQuery, ListState } from '@/lib/list-state';

// --- general instructions ----------------------------------------------------------------------------------------------
/** The text as the API stores it: one kind of line end, no trailing blanks, no blank lines around. */
export const normalizeInstructions = (text: string): string =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .trim();

export type InstructionsDraft = {
  chars: number;
  left: number;
  /** longer than the API accepts: nothing can be saved */
  over: boolean;
  /** the last tenth of the allowed length */
  near: boolean;
  /** what would be saved differs from the text in force */
  dirty: boolean;
  /** the editor was emptied: nothing is saved from here (erasing every rule is an action of the danger zone) */
  clears: boolean;
  /** why « Enregistrer » is greyed, as a key suffix (`bo.ai.instructions.blocked.<x>`), or null */
  blocked: 'unchanged' | 'tooLong' | 'empty' | null;
};
export function instructionsDraft(draft: string, saved: string, max: number): InstructionsDraft {
  const next = normalizeInstructions(draft);
  const chars = next.length;
  const over = chars > max;
  const dirty = next !== normalizeInstructions(saved);
  return { chars, left: max - chars, over, near: !over && chars >= max * 0.9, dirty, clears: dirty && chars === 0, blocked: over ? 'tooLong' : !dirty ? 'unchanged' : chars === 0 ? 'empty' : null };
}

/** A ready rule is already in the text (blanks and case ignored): « Ajouter » is greyed. */
export const hasRule = (text: string, rule: string): boolean => {
  const flat = (v: string) => v.replace(/\s+/g, ' ').trim().toLowerCase();
  return flat(text).includes(flat(rule));
};

/** The text with a ready rule added as its last line (one line break before it; the text itself is not touched). */
export const appendRule = (text: string, rule: string): string => {
  const base = text.replace(/\s+$/, '');
  return base ? `${base}\n${rule.trim()}` : rule.trim();
};

/** Why a model cannot be saved from the editor, as a key suffix (`bo.ai.instructions.models.blocked.<x>`), or null. */
export const modelBlocked = (draft: string, max: number): 'empty' | 'tooLong' | null => {
  const chars = normalizeInstructions(draft).length;
  return chars === 0 ? 'empty' : chars > max ? 'tooLong' : null;
};

/** A version may be restored when it is not the one in force and its text differs from it. */
export const canRestore = (v: Pick<BoAiInstructionsVersionDto, 'current' | 'text'>, currentText: string): 'current' | 'same' | null => (v.current ? 'current' : normalizeInstructions(v.text) === normalizeInstructions(currentText) ? 'same' : null);

/** First line of a text, cut for a table cell. */
export const firstLine = (text: string, max = 90): string => {
  const line = (text.split('\n').find((l) => l.trim()) ?? '').trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};

// --- figures -----------------------------------------------------------------------------------------------------------
/** `part / whole` in %, one decimal; null when there is nothing to divide by. */
export const rate = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

/** A delay as the eye reads it: « 850 ms », « 2,4 s » (the decimal sign is the caller's). */
export const delayParts = (ms: number | null | undefined): { value: number; unit: 'ms' | 's' } | null => (ms === null || ms === undefined ? null : ms < 1000 ? { value: Math.round(ms), unit: 'ms' } : { value: Math.round(ms / 100) / 10, unit: 's' });

/** Hundredths of a dinar ⇒ dinars with two decimals (the cost of ONE call is far under a dinar). */
export const centimesToDa = (c: number | null | undefined): number | null => (c === null || c === undefined ? null : c / 100);

/** `2026-12-03` ⇒ « 03/12 » under a bar of the chart. */
export const dayTick = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}`;

/**
 * The parameters of a figure route: a custom range is sent only when both days are chosen (one day alone is not a range —
 * the list keeps the period until the second day is picked).
 */
export function rangedQuery(q: ApiQuery): ApiQuery {
  const next = { ...q };
  if (!(next.from && next.to)) {
    delete next.from;
    delete next.to;
  } else delete next.period;
  return next;
}

/** The sort a grouped table opens with: the days from the newest, anything else from the biggest. */
export const groupSort = (groupBy: string, biggest: string): string => (groupBy === 'day' ? '-label' : biggest);

// --- lists read as a whole array ------------------------------------------------------------------------------------------
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const cmp = (a: string | number, b: string | number) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'fr', { numeric: true, sensitivity: 'base' }));

/**
 * Search, filters, sort and page of a list whose route returns every row: `text` = what the search reads, `values` = the
 * value of each URL filter for a row, `sortValue` = the value of each sort key. Unknown sort ⇒ the order of the route.
 */
export function localList<T>(all: readonly T[], s: Pick<ListState, 'q' | 'filters' | 'sort' | 'page' | 'pageSize'>, o: { text: (r: T) => string; values?: Record<string, (r: T) => string | string[]>; sortValue?: Record<string, (r: T) => string | number> }): { rows: T[]; total: number } {
  const q = fold(s.q.trim());
  let rows = all.filter((r) => !q || fold(o.text(r)).includes(q));
  for (const [name, wanted] of Object.entries(s.filters)) {
    const pick = o.values?.[name];
    if (!pick) continue;
    const want = Array.isArray(wanted) ? wanted : [String(wanted)];
    rows = rows.filter((r) => {
      const has = pick(r);
      return (Array.isArray(has) ? has : [has]).some((v) => want.includes(v));
    });
  }
  const desc = s.sort.startsWith('-');
  const by = o.sortValue?.[desc ? s.sort.slice(1) : s.sort];
  if (by) rows = rows.map((r, i) => ({ r, i })).sort((a, b) => (desc ? -1 : 1) * cmp(by(a.r), by(b.r)) || a.i - b.i).map((x) => x.r);
  const total = rows.length;
  const start = (Math.max(1, s.page) - 1) * s.pageSize;
  return { rows: rows.slice(start, start + s.pageSize), total };
}

// --- routes « Modèles par usage » -----------------------------------------------------------------------------------------
/** Providers named by the routes, for the « Fournisseur » filter. */
export const routeProviders = (routes: readonly AiRouteDto[]): string[] => [...new Set(routes.flatMap((r) => [r.primary.provider, r.fallback?.provider ?? '']).filter(Boolean))].sort((a, b) => a.localeCompare(b));
/**
 * `providerIds` = the record id of each provider by its name (the routes name their providers; the « Fournisseur » picker
 * keeps ids): a route is kept when its main or its backup model is one of the chosen models / belongs to a chosen provider.
 */
export const routeList = (routes: readonly AiRouteDto[], s: ListState, capLabel: (c: string) => string, providerIds: Readonly<Record<string, string>> = {}) =>
  localList(routes, s, {
    text: (r) => `${capLabel(r.capability)} ${r.primary.provider} ${r.primary.label} ${r.fallback ? `${r.fallback.provider} ${r.fallback.label}` : ''}`,
    values: {
      provider: (r) => [r.primary.provider, r.fallback?.provider ?? ''].filter(Boolean),
      providerId: (r) => [r.primary.provider, r.fallback?.provider ?? ''].map((name) => providerIds[name] ?? '').filter(Boolean),
      modelId: (r) => [r.primary.modelId, r.fallback?.modelId ?? ''].filter(Boolean),
      state: (r) => r.state,
    },
    sortValue: { capability: (r) => capLabel(r.capability), primary: (r) => `${r.primary.provider} ${r.primary.label}`, fallback: (r) => (r.fallback ? `${r.fallback.provider} ${r.fallback.label}` : ''), credits: (r) => r.credits, margin: (r) => r.marginPct ?? -Infinity, state: (r) => r.state },
  });

// --- agent templates ------------------------------------------------------------------------------------------------------
type Loc = 'fr' | 'ar' | 'en';
export const presetName = (p: Pick<AgentPresetAdminDto, 'name' | 'key'>, locale: string): string => p.name[locale as Loc] || p.name.fr || p.key;
/** The state a template is listed under: « Recommandé » is a published template with that badge. */
export const presetState = (p: Pick<AgentPresetAdminDto, 'status' | 'badge'>): 'archived' | 'recommended' | 'published' | 'draft' => (p.status === 'archived' ? 'archived' : p.status === 'published' ? (p.badge === 'recommended' ? 'recommended' : 'published') : 'draft');
export const presetSectors = (presets: readonly Pick<AgentPresetAdminDto, 'sectors'>[]): string[] => [...new Set(presets.flatMap((p) => p.sectors))].sort((a, b) => a.localeCompare(b));
export const presetList = (presets: readonly AgentPresetAdminDto[], s: ListState, locale: string) =>
  localList(presets, s, {
    text: (p) => `${p.name.fr} ${p.name.ar ?? ''} ${p.name.en ?? ''} ${p.key} ${p.sectors.join(' ')}`,
    values: { status: (p) => p.status, sector: (p) => p.sectors },
    sortValue: { name: (p) => presetName(p, locale), version: (p) => p.currentVersion, shops: (p) => p.shops ?? 0, agents: (p) => p.agents, status: (p) => p.status, order: (p) => p.sortOrder },
  });

/** `key` of a new template from its French name: lower case, no accents, `_` between words. */
export const presetKey = (name: string): string =>
  name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 40);
