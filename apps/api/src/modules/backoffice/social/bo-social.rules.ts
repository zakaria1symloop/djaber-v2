// Pure rules of the « Réseaux sociaux » area (docs/specs/15-back-office-v3.md §5.7) — unit-tested in `bo-social.rules.spec.ts`.
import { BO_SOCIAL_PAGE_SORTS, BO_SOCIAL_PERIOD_HOURS, type BoSocialDeliveryKind, type BoSocialPageFigures, type BoSocialPeriod } from '@djaber/shared';

/** Start of the rolling period that ends at `now`. */
export const periodSince = (period: BoSocialPeriod, now: Date): Date => new Date(now.getTime() - BO_SOCIAL_PERIOD_HOURS[period] * 3_600_000);

/**
 * Share of the customers' messages the AI answered, as a whole percentage; null when nothing was received (a page without
 * a message has no rate — never « 0 % », never « 100 % »). Capped to 0–100 whatever the counters say.
 */
export const aiRatePct = (received: number, aiAnswered: number): number | null => (received > 0 ? Math.min(100, Math.max(0, Math.round((aiAnswered / received) * 100))) : null);

export const pageFigures = (r: { received?: number | null; answered?: number | null; orders?: number | null } | undefined): BoSocialPageFigures => {
  const received = Number(r?.received ?? 0);
  const aiAnswered = Math.min(received, Number(r?.answered ?? 0));
  return { received, aiAnswered, aiRatePct: aiRatePct(received, aiAnswered), orders: Number(r?.orders ?? 0) };
};

/** `-messages` ⇒ `{ key: 'messages', desc: true }`; an unknown or missing sort ⇒ the last message first. */
export const pageSort = (sort: string | undefined): { key: (typeof BO_SOCIAL_PAGE_SORTS)[number]; desc: boolean } => {
  const key = sort?.replace(/^-/, '');
  return (BO_SOCIAL_PAGE_SORTS as readonly string[]).includes(key ?? '') ? { key: key as (typeof BO_SOCIAL_PAGE_SORTS)[number], desc: sort!.startsWith('-') } : { key: 'lastMessageAt', desc: true };
};

/** The search text as a `LIKE` pattern: `%`, `_` and `\` of the text are read as themselves. */
export const likePattern = (text: string, mode: 'contains' | 'prefix' = 'contains'): string => {
  const safe = text.trim().replace(/[\\%_]/g, '\\$&');
  return mode === 'prefix' ? `${safe}%` : `%${safe}%`;
};

/** The identifier of the page at Meta: a released page keeps its history under `<id>#<stamp>` — the screen reads `<id>`. */
export const publicExternalId = (externalId: string): string => externalId.split('#')[0]!;
export const isReleased = (externalId: string): boolean => externalId.includes('#');

/** One entry per hour 0–23 of the day, the hours without a delivery at 0. */
export const hourBuckets = (rows: readonly { hour: number; received: number }[]): { hour: number; received: number }[] => {
  const by = new Map(rows.map((r) => [Number(r.hour), Number(r.received)]));
  return Array.from({ length: 24 }, (_, hour) => ({ hour, received: by.get(hour) ?? 0 }));
};

/** What a delivery of Meta carried, read from its envelope. */
export const deliveryKind = (r: { isMessage?: boolean | null; isPostback?: boolean | null; isRead?: boolean | null }): BoSocialDeliveryKind => (r.isMessage ? 'message' : r.isPostback ? 'postback' : r.isRead ? 'read' : 'other');

/**
 * The text of a handling error as the screen may show it: one line, 160 characters at most, and no long run of digits (an
 * identifier or a phone number that an exception message could carry is replaced by « … »).
 */
export const safeErrorText = (error: string): string =>
  error
    .replace(/\s+/g, ' ')
    .replace(/\+?\d[\d .-]{6,}\d/g, '…')
    .trim()
    .slice(0, 160);

/** The errors of the period grouped by their shown text (two raw texts may read the same once shortened), most frequent first. */
export const groupErrors = (rows: readonly { error: string; count: number; lastAt: Date }[], max = 8): { error: string; count: number; lastAt: string }[] => {
  const by = new Map<string, { count: number; lastAt: Date }>();
  for (const r of rows) {
    const key = safeErrorText(r.error) || '—';
    const cur = by.get(key);
    by.set(key, { count: (cur?.count ?? 0) + Number(r.count), lastAt: cur && cur.lastAt > r.lastAt ? cur.lastAt : r.lastAt });
  }
  return [...by.entries()]
    .map(([error, v]) => ({ error, count: v.count, lastAt: v.lastAt.toISOString() }))
    .sort((a, b) => b.count - a.count || (a.lastAt < b.lastAt ? 1 : -1))
    .slice(0, max);
};
