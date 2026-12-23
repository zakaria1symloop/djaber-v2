// Text search of the back office lists. Prisma's `contains` hands `%` and `_` to LIKE as jokers (found on the home
// search, 23/12/2026: « %% » listed every shop): what the administrator types is searched as written.
export const literal = (q: string): string => q.replace(/[\\%_]/g, '\\$&');
