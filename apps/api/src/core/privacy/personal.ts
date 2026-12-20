// UX-117 (owner decision 02/12): the customer's name and street inside messages are hidden in the admin viewers (ADM-17) and in the
// inbox read through « Se connecter en tant que ». Two sources: what the shop stored about the customer (record, addresses, orders)
// and the « Nom » / « Adresse » lines of the order recap. Free text of an address never stored may stay readable.
import { prisma } from '@djaber/db';
import { maskName, maskText } from './mask';

export type Personal = { names: string[]; streets: string[] };
const NONE: Personal = { names: [], streets: [] };

const escape = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The value in a text whatever its case and spacing, as whole words. */
const finder = (v: string) => new RegExp(`(?<![\\p{L}\\p{N}])${v.trim().split(/\s+/).map(escape).join('\\s+')}(?![\\p{L}\\p{N}])`, 'giu');
const longestFirst = (list: (string | null | undefined)[], min: number) => [...new Set(list.map((x) => (x ?? '').trim()).filter((x) => x.length >= min))].sort((a, b) => b.length - a.length);

const NAME_LINE = /^(\s*(?:Nom|Name|Smitek|الاسم)\s*:\s*)(\S.*)$/gimu;
const ADDRESS_LINE = /^(\s*(?:Adresse|Address|العنوان)\s*:\s*)(\S.*)$/gimu;

/** « cité 500 logements, Bab Ezzouar, Alger » ⇒ « ••••, Bab Ezzouar, Alger »: the commune and the wilaya stay (04 §17). */
const maskAddressLine = (value: string): string => {
  const parts = value.split(/\s*[,،]\s*/);
  const keep = parts.length >= 3 ? 2 : parts.length === 2 ? 1 : 0;
  return ['••••', ...(keep ? parts.slice(-keep) : [])].join(value.includes('،') ? '، ' : ', ');
};

/** Phones (`maskText`), the recap's name and address lines, then every stored name and street of the customer. Pure. */
export const maskPersonal = (t: string | null | undefined, p: Personal = NONE): string | null => {
  if (!t) return t ?? null;
  let out = t.replace(NAME_LINE, (_m, head: string, v: string) => head + maskName(v)).replace(ADDRESS_LINE, (_m, head: string, v: string) => head + maskAddressLine(v));
  for (const s of longestFirst(p.streets, 4)) out = out.replace(finder(s), '••••');
  for (const n of longestFirst(p.names, 3)) out = out.replace(finder(n), maskName(n));
  return maskText(out);
};

/** What is stored about the customer of each conversation. */
export const loadPersonal = async (conversationIds: string[]): Promise<Map<string, Personal>> => {
  const ids = [...new Set(conversationIds)];
  if (!ids.length) return new Map();
  const convs = await prisma.conversation.findMany({ where: { id: { in: ids } }, select: { id: true, clientId: true, context: true, client: { select: { name: true, addresses: { select: { address: true } } } } } });
  const clientIds = convs.flatMap((c) => (c.clientId ? [c.clientId] : []));
  const orders = await prisma.order.findMany({ where: { OR: [{ conversationId: { in: ids } }, ...(clientIds.length ? [{ clientId: { in: clientIds } }] : [])] }, select: { conversationId: true, clientId: true, clientName: true, address: true } });
  return new Map(
    convs.map((c) => {
      const own = orders.filter((o) => o.conversationId === c.id || (c.clientId !== null && o.clientId === c.clientId));
      const display = (c.context as { displayName?: unknown } | null)?.displayName;
      return [
        c.id,
        {
          names: [c.client?.name, typeof display === 'string' ? display : null, ...own.map((o) => o.clientName)].filter((x): x is string => !!x),
          streets: [...(c.client?.addresses ?? []).map((a) => a.address), ...own.map((o) => o.address)].filter((x): x is string => !!x),
        },
      ] as const;
    }),
  );
};
