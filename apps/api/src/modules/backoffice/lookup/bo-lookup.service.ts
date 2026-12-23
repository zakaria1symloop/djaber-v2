// New back office — the records a filter can be set to (docs/specs/15-back-office-v3.md §3 « Filters by relation »).
// One read for every relation a list filters on: the shop, its owner, an account, a member of the platform team, a member
// of a shop, the offer, the pack, the promo code, the wilaya, the commune, the category, the product, the page, the agent,
// the agent template, the AI provider and its models. Names only (never a customer, never a secret); reads only.
import { Injectable } from '@nestjs/common';
import { BO_LOOKUP_LIMIT, type BoLookupEntity, type BoLookupOptionDto, type BoLookupQuery } from '@djaber/shared';
import { prisma, TenantContext, type Prisma } from '@djaber/db';
import { algiersDay } from '../../../core/time/algiers';
import { adminLocale, pickLocal } from '../../admin-core/admin.util';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const has = (q: string) => ({ contains: q, mode: 'insensitive' as const });
const fullName = (u: { firstName: string; lastName: string }) => `${u.firstName} ${u.lastName}`.trim();
const local = (v: unknown, fallback: string) => {
  const n = pickLocal(v);
  return typeof n === 'string' && n ? n : fallback;
};
const userSelect = { id: true, firstName: true, lastName: true, email: true } as const;
type Opt = BoLookupOptionDto;
/** Incidents read for one search of their title (the newest ones; an older incident is found by the period of its list). */
const INCIDENTS_READ = 200;

/** Keeps the chosen records first, then the search results, each once, `BO_LOOKUP_LIMIT` results at most after them. */
export const mergeOptions = (picked: Opt[], found: Opt[]): Opt[] => {
  const seen = new Set(picked.map((o) => o.id));
  return [...picked, ...found.filter((o) => !seen.has(o.id)).slice(0, BO_LOOKUP_LIMIT)];
};

@Injectable()
export class BoLookupService {
  lookup(entity: BoLookupEntity, query: BoLookupQuery): Promise<BoLookupOptionDto[]> {
    const q = query.q && query.q.length ? query.q : null;
    const ids = query.ids ?? [];
    const uuids = ids.filter((i) => UUID.test(i));
    const ints = ids.map(Number).filter((n) => Number.isInteger(n) && n > 0);
    const ar = adminLocale() === 'ar';
    /** runs the same read for the chosen ids and for the search, and merges both */
    const both = async <W, R>(byIds: W | null, search: W, read: (where: W, take: number) => Promise<R[]>, toOption: (r: R) => Opt) => {
      const [picked, found] = await Promise.all([byIds ? read(byIds, ids.length) : Promise.resolve([] as R[]), read(search, BO_LOOKUP_LIMIT + ids.length)]);
      return mergeOptions(picked.map(toOption), found.map(toOption));
    };
    const idIn = uuids.length ? { id: { in: uuids } } : null;

    return TenantContext.runSystem(async () => {
      switch (entity) {
        case 'workspace':
          return both<Prisma.WorkspaceWhereInput, { id: string; name: string; owner: { email: string } | null }>(
            idIn,
            { deletedAt: null, ...(q ? { OR: [{ name: has(q) }, { owner: { email: has(q) } }] } : {}) },
            (where, take) => prisma.workspace.findMany({ where, take, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, name: true, owner: { select: { email: true } } } }),
            (w) => ({ id: w.id, label: w.name, hint: w.owner?.email ?? null }),
          );
        case 'owner':
        case 'user':
        case 'admin': {
          const scope: Prisma.UserWhereInput = entity === 'owner' ? { ownedWorkspaceId: { not: null } } : entity === 'admin' ? { platformRole: { not: 'none' } } : {};
          return both<Prisma.UserWhereInput, { id: string; firstName: string; lastName: string; email: string }>(
            idIn,
            { deletedAt: null, ...scope, ...(q ? { OR: [{ firstName: has(q) }, { lastName: has(q) }, { email: has(q) }] } : {}) },
            (where, take) => prisma.user.findMany({ where, take, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { id: 'asc' }], select: userSelect }),
            (u) => ({ id: u.id, label: fullName(u) || u.email, hint: u.email }),
          );
        }
        case 'member': {
          if (!query.workspaceId) return [];
          const rows = await prisma.membership.findMany({
            where: { workspaceId: query.workspaceId, ...(q ? { user: { OR: [{ firstName: has(q) }, { lastName: has(q) }, { email: has(q) }] } } : {}) },
            take: BO_LOOKUP_LIMIT,
            orderBy: { createdAt: 'asc' },
            select: { role: true, user: { select: userSelect } },
          });
          return rows.map((m) => ({ id: m.user.id, label: fullName(m.user) || m.user.email, hint: m.role }));
        }
        case 'plan':
          return both<Prisma.PlanWhereInput, { id: string; slug: string; name: unknown }>(
            idIn,
            q ? { slug: has(q) } : {},
            (where, take) => prisma.plan.findMany({ where, take, orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { slug: 'asc' }], select: { id: true, slug: true, name: true } }),
            (p) => ({ id: p.id, label: local(p.name, p.slug), hint: p.slug }),
          );
        case 'pack':
          return both<Prisma.CreditPackWhereInput, { id: string; slug: string; name: unknown }>(
            idIn,
            q ? { slug: has(q) } : {},
            (where, take) => prisma.creditPack.findMany({ where, take, orderBy: { slug: 'asc' }, select: { id: true, slug: true, name: true } }),
            (p) => ({ id: p.id, label: local(p.name, p.slug), hint: p.slug }),
          );
        case 'promo':
          return both<Prisma.PromoCodeWhereInput, { id: string; code: string }>(
            idIn,
            q ? { code: has(q) } : {},
            (where, take) => prisma.promoCode.findMany({ where, take, orderBy: { code: 'asc' }, select: { id: true, code: true } }),
            (p) => ({ id: p.id, label: p.code, hint: null }),
          );
        case 'wilaya': {
          // 69 rows: the whole list, filtered here (a name is searched in both scripts)
          const rows = await prisma.wilaya.findMany({ orderBy: { id: 'asc' }, select: { id: true, code: true, nameFr: true, nameAr: true } });
          const low = q?.toLowerCase();
          return rows
            .filter((w) => !low || w.nameFr.toLowerCase().includes(low) || w.nameAr.includes(q!) || w.code.startsWith(low))
            .map((w) => ({ id: String(w.id), label: ar ? w.nameAr : w.nameFr, hint: w.code }));
        }
        case 'commune':
          return both<Prisma.CommuneWhereInput, { id: number; nameFr: string; nameAr: string; wilaya: { nameFr: string; nameAr: string } }>(
            ints.length ? { id: { in: ints } } : null,
            { ...(query.wilayaId ? { wilayaId: query.wilayaId } : {}), ...(q ? { OR: [{ nameFr: has(q) }, { nameAr: { contains: q } }] } : {}) },
            (where, take) => prisma.commune.findMany({ where, take, orderBy: [{ nameFr: 'asc' }, { id: 'asc' }], select: { id: true, nameFr: true, nameAr: true, wilaya: { select: { nameFr: true, nameAr: true } } } }),
            (c) => ({ id: String(c.id), label: ar ? c.nameAr : c.nameFr, hint: ar ? c.wilaya.nameAr : c.wilaya.nameFr }),
          );
        case 'category':
          return both<Prisma.CategoryWhereInput, { id: string; name: string; workspace: { name: string } }>(
            idIn,
            { deletedAt: null, ...(query.workspaceId ? { workspaceId: query.workspaceId } : {}), ...(q ? { name: has(q) } : {}) },
            (where, take) => prisma.category.findMany({ where, take, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, name: true, workspace: { select: { name: true } } } }),
            (c) => ({ id: c.id, label: c.name, hint: c.workspace.name }),
          );
        case 'product':
          return both<Prisma.ProductWhereInput, { id: string; name: string; sku: string; workspace: { name: string } }>(
            idIn,
            { deletedAt: null, ...(query.workspaceId ? { workspaceId: query.workspaceId } : {}), ...(q ? { OR: [{ name: has(q) }, { sku: has(q) }] } : {}) },
            (where, take) => prisma.product.findMany({ where, take, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, name: true, sku: true, workspace: { select: { name: true } } } }),
            (p) => ({ id: p.id, label: p.name, hint: `${p.sku} · ${p.workspace.name}` }),
          );
        case 'channel':
          return both<Prisma.ChannelWhereInput, { id: string; name: string; platform: string; workspace: { name: string } }>(
            idIn,
            { ...(query.workspaceId ? { workspaceId: query.workspaceId } : {}), ...(q ? { OR: [{ name: has(q) }, { externalId: { startsWith: q } }] } : {}) },
            (where, take) => prisma.channel.findMany({ where, take, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, name: true, platform: true, workspace: { select: { name: true } } } }),
            (c) => ({ id: c.id, label: c.name, hint: `${c.platform} · ${c.workspace.name}` }),
          );
        case 'agent':
          return both<Prisma.AgentWhereInput, { id: string; name: string; workspace: { name: string } }>(
            idIn,
            { deletedAt: null, ...(query.workspaceId ? { workspaceId: query.workspaceId } : {}), ...(q ? { name: has(q) } : {}) },
            (where, take) => prisma.agent.findMany({ where, take, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, name: true, workspace: { select: { name: true } } } }),
            (a) => ({ id: a.id, label: a.name, hint: a.workspace.name }),
          );
        case 'preset':
          return both<Prisma.AgentPresetWhereInput, { id: string; key: string; name: unknown }>(
            idIn,
            q ? { key: has(q) } : {},
            (where, take) => prisma.agentPreset.findMany({ where, take, orderBy: { key: 'asc' }, select: { id: true, key: true, name: true } }),
            (p) => ({ id: p.id, label: local(p.name, p.key), hint: p.key }),
          );
        case 'aiProvider': {
          const rows = await prisma.aiProvider.findMany({ orderBy: { displayName: 'asc' }, select: { id: true, key: true, displayName: true } });
          const low = q?.toLowerCase();
          return rows.filter((p) => !low || p.displayName.toLowerCase().includes(low)).map((p) => ({ id: p.id, label: p.displayName, hint: p.key }));
        }
        case 'aiModel':
          return both<Prisma.AiModelWhereInput, { id: string; displayName: string; provider: { displayName: string } }>(
            idIn,
            q ? { OR: [{ displayName: has(q) }, { provider: { displayName: has(q) } }] } : {},
            (where, take) => prisma.aiModel.findMany({ where, take, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], select: { id: true, displayName: true, provider: { select: { displayName: true } } } }),
            (m) => ({ id: m.id, label: m.displayName, hint: m.provider.displayName }),
          );
        case 'incident': {
          // the title is one JSON value written in three languages: the latest incidents are read and searched here
          const select = { id: true, title: true, startedAt: true } as const;
          const [picked, latest] = await Promise.all([
            idIn ? prisma.incident.findMany({ where: idIn, select }) : Promise.resolve([]),
            prisma.incident.findMany({ orderBy: [{ startedAt: 'desc' }, { id: 'desc' }], take: INCIDENTS_READ, select }),
          ]);
          const low = q?.toLowerCase();
          const named = (i: { title: unknown }) => !low || Object.values((i.title ?? {}) as Record<string, unknown>).some((v) => typeof v === 'string' && v.toLowerCase().includes(low));
          const toOption = (i: { id: string; title: unknown; startedAt: Date }): Opt => ({ id: i.id, label: local(i.title, '—'), hint: algiersDay(i.startedAt) });
          return mergeOptions(picked.map(toOption), latest.filter(named).map(toOption));
        }
      }
    });
  }
}
