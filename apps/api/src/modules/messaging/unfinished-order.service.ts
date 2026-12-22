// Unfinished orders « Commandes non finalisées » / « طلبات معلقة » (03 ORD-13; PV-DJABER-02 R5, CDC §2.3 « garder une trace du client qui a donné
// son numéro sans finaliser sa commande », client rows 55 / 88: also the products asked while out of stock or short).
// - Written by the customer's message (a number left, whoever answers the thread) and by the end of an AI turn (products chosen, products missing,
//   what the customer said of themselves); the conversation row is locked by both callers.
// - Closed by an order of the same conversation, client or number (a missing product the order does not hold stays open), by the team
//   (« Marquer comme traitée ») or by the customer who refuses the recap.
// - Shop option `unfinishedOrderRows` (03 §20 « Options de la boutique », owner decision 21/12/2026, client row 88 / PV-01 R4-R5):
//   « per_request » (default) — one row per request: after 6 h of silence on the row, or after its recap when the customer asks for other
//   products, what comes next opens a NEW row; the older row keeps its own products, reason and date and stays to handle; an order closes
//   the rows of the products it holds. « per_conversation » — one open row per conversation, as before 21/12.
import { Injectable } from '@nestjs/common';
import { prisma, TenantContext, type Conversation, type Order, type Prisma, type Tx, type UnfinishedOrder } from '@djaber/db';
import { normalizePhoneDz, isPhoneDz, UNFINISHED_LIVE_MIN, type OrderDraft, type UnfinishedOrderItem, type UnfinishedOrdersQuery, type UnfinishedOrdersStats, type UnfinishedOrderView } from '@djaber/shared';
import { AppException, notFound } from '../../core/errors/app.exception';
import { page, toSkipTake, type Page } from '../../core/http/pagination';
import { OutboxService } from '../../core/outbox/outbox.service';
import { impersonating, maskName, maskPhone, viewerUserId } from '../../core/privacy/mask';
import type { ChosenItem } from '../ai/tools/order-confirmation';
import { fold, matchWilaya } from '../ai/tools/wilaya-aliases';
import { channelRef } from '../channels/channel.service';
import { shopOptionsOf } from '../workspace/shop-options';
import { isGenericName } from './conversation-resolver';
import { contextOf, type ConversationContext } from './messaging.presenter';
import { answeredByOrder, leftAfterOrder, mergeItems, numberLeft, reasonOf, silentTooLong, startsNewRequest, type RawItem } from './unfinished-order.rules';

const DAY = 86_400_000;
const OPEN_ORDER: Order['status'][] = ['new', 'confirmed', 'preparing'];
type Conv = Pick<Conversation, 'id' | 'workspaceId' | 'clientId'>;
type Contact = Pick<UnfinishedOrder, 'name' | 'phone' | 'phone2' | 'wilaya' | 'commune' | 'address'>;

const itemsOf = (u: Pick<UnfinishedOrder, 'items'>): UnfinishedOrderItem[] => (Array.isArray(u.items) ? (u.items as unknown as UnfinishedOrderItem[]) : []);
const phoneOr = (v: string | null | undefined): string | null => (v && isPhoneDz(normalizePhoneDz(v)) ? normalizePhoneDz(v) : null);

const include = {
  conversation: { select: { clientId: true, lastCustomerMessageAt: true, client: { select: { name: true, phone: true, phone2: true, isPlaceholder: true } }, channel: true } },
  order: { select: { id: true, number: true } },
  closedBy: { select: { id: true, firstName: true, lastName: true } },
} as const satisfies Prisma.UnfinishedOrderInclude;
type Row = Prisma.UnfinishedOrderGetPayload<{ include: typeof include }>;
/** « per_request »: who the customer is on the newest open row of the conversation, for an older row that lacks it. */
type Later = Pick<UnfinishedOrder, 'name' | 'phone' | 'phone2'>;
/** The row's own name and numbers first; what the customer gave since only where the row has none (a second number only with its first). */
const identityOf = (u: Pick<UnfinishedOrder, 'name' | 'phone' | 'phone2'>, later?: Later | null): Later => ({ name: u.name ?? later?.name ?? null, phone: u.phone ?? later?.phone ?? null, phone2: u.phone2 ?? (u.phone ? null : (later?.phone2 ?? null)) });

@Injectable()
export class UnfinishedOrderService {
  constructor(private readonly outbox: OutboxService) {}

  // --- writes (inside the caller's transaction) --------------------------------------------------------------------------
  private async changed(tx: Tx, u: Pick<UnfinishedOrder, 'id' | 'workspaceId'>) {
    await this.outbox.ws(tx, `ws:${u.workspaceId}`, 'order.unfinished', { id: u.id });
  }
  /** The open row of the conversation — with « per_request » the newest one: the request the customer is on. */
  private open(tx: Tx, conversationId: string) {
    return tx.unfinishedOrder.findFirst({ where: { conversationId, status: 'open' }, orderBy: { createdAt: 'desc' } });
  }
  /** Shop option `unfinishedOrderRows`: one row per request (default), or one per conversation. Read only where the two choices differ. */
  private async perRequest(db: Tx | typeof prisma, workspaceId: string): Promise<boolean> {
    return (await shopOptionsOf(db, workspaceId)).unfinishedOrderRows === 'per_request';
  }
  private async close(tx: Tx, u: UnfinishedOrder, data: Prisma.UnfinishedOrderUncheckedUpdateInput) {
    await tx.unfinishedOrder.update({ where: { id: u.id }, data: { closedAt: new Date(), ...data } });
    await this.changed(tx, u);
  }

  /** A customer message holding a phone number: kept at once, whether or not the AI answers this thread (paused, no agent, no credits). */
  async messageIn(tx: Tx, conv: Conv & Pick<Conversation, 'context'>, text: string | null, at: Date): Promise<void> {
    const phone = numberLeft(text);
    const latest = await this.open(tx, conv.id);
    // « per_request »: a row the customer left silent for 6 h takes nothing more — not even this message's date, so the AI turn that
    // follows still sees the silence; a number left now is a new row
    const open = latest && silentTooLong(latest.lastActivityAt, at) && (await this.perRequest(tx, conv.workspaceId)) ? null : latest;
    if (!phone) {
      if (open) await tx.unfinishedOrder.update({ where: { id: open.id }, data: { lastActivityAt: at } });
      return;
    }
    // the number of an order still open, or a correction of an order of the day, is no new request
    if (!open) {
      const own: Prisma.OrderWhereInput[] = [{ conversationId: conv.id }, { clientPhone: phone }, ...(conv.clientId ? [{ clientId: conv.clientId }] : [])];
      if (await tx.order.findFirst({ where: { status: { in: OPEN_ORDER }, OR: own, AND: [{ OR: [{ clientPhone: phone }, { orderedAt: { gte: new Date(at.getTime() - DAY) } }] }] }, select: { id: true } })) return;
    }
    const said = contextOf(conv).customer;
    // (a new row starts with who the customer is on the row before it: name, other number, place)
    const contact: Contact = { name: latest?.name ?? said?.name ?? null, phone, phone2: latest?.phone && latest.phone !== phone ? latest.phone : (latest?.phone2 ?? null), wilaya: latest?.wilaya ?? said?.wilaya ?? null, commune: latest?.commune ?? said?.commune ?? null, address: latest?.address ?? said?.address ?? null };
    const row = open
      ? await tx.unfinishedOrder.update({ where: { id: open.id }, data: { ...contact, lastActivityAt: at } })
      : await tx.unfinishedOrder.create({ data: { workspaceId: conv.workspaceId, conversationId: conv.id, reason: 'contact', ...contact, lastActivityAt: at } });
    await this.changed(tx, row);
  }

  /** End of an AI turn (not of a turn that placed an order: `ordered` closed the row with it). */
  async turnDone(
    tx: Tx,
    conv: Conv,
    i: { customer: ConversationContext['customer']; chosen: ChosenItem[]; missing: RawItem[]; dropped: boolean; lookedUp: string[]; recapShownAt: string | null; since: Date },
  ): Promise<void> {
    const open = await this.open(tx, conv.id);
    // « non, annulez »: the customer gave the order up — what the shop lacked stays
    // (« per_request »: the recap they refuse may wait on an older row than the newest one — a product asked since, out of stock, has its own)
    const refused = i.dropped && open && !open.recapShownAt ? ((await tx.unfinishedOrder.findFirst({ where: { conversationId: conv.id, status: 'open', recapShownAt: { not: null } }, orderBy: { createdAt: 'desc' } })) ?? open) : open;
    if (i.dropped && refused && !itemsOf(refused).some((x) => x.missing)) return this.close(tx, refused, { status: 'dismissed' });
    // the number the AI had asked for to find an order
    if (open && open.reason === 'contact' && open.phone && i.lookedUp.includes(open.phone) && open.createdAt >= i.since && !i.chosen.length && !i.missing.length) {
      await tx.unfinishedOrder.delete({ where: { id: open.id } });
      return this.changed(tx, open);
    }
    const chosen = i.dropped ? [] : await this.notOrdered(tx, conv, i.chosen);
    const asked: RawItem[] = chosen.map((c) => ({ productId: c.productId, variantId: c.variantId, quantity: c.quantity ?? 1, missing: false, available: null }));
    // « per_request » (client row 88): after 6 h of silence on the row, or after its recap when the customer asks for other products,
    // this turn is another request — the row is left as it is (its products, its reason, its date) and a new one is written
    const another = !!open && startsNewRequest({ lastActivityAt: open.lastActivityAt, recapShown: !!open.recapShownAt, items: itemsOf(open) }, { at: i.since, asked: [...asked, ...i.missing] }) && (await this.perRequest(tx, conv.workspaceId));
    const kept = another ? null : open;
    if (!kept && !chosen.length && !i.missing.length) return;
    const items = mergeItems(kept ? itemsOf(kept) : [], await this.named(tx, asked), await this.named(tx, i.missing));
    if (!kept && !items.length) return;
    const c = i.customer;
    // who the customer is does not change with the request: a new row starts with the name, numbers and place of the row before it
    const contact: Contact = { name: c?.name ?? open?.name ?? null, phone: phoneOr(c?.phone) ?? open?.phone ?? null, phone2: phoneOr(c?.phone2) ?? open?.phone2 ?? null, wilaya: c?.wilaya ?? open?.wilaya ?? null, commune: c?.commune ?? open?.commune ?? null, address: c?.address ?? open?.address ?? null };
    const shown = i.recapShownAt ? new Date(i.recapShownAt) : null;
    // the recap that still waits in the conversation is the older row's: a new request has one only when it was shown in this turn
    const recapShownAt = shown && (kept ? shown >= kept.createdAt : !another || shown >= i.since) ? shown : (kept?.recapShownAt ?? null);
    const data = { ...contact, items: items as unknown as Prisma.InputJsonValue, recapShownAt, reason: reasonOf(items, !!recapShownAt) };
    const row = kept ? await tx.unfinishedOrder.update({ where: { id: kept.id }, data }) : await tx.unfinishedOrder.create({ data: { workspaceId: conv.workspaceId, conversationId: conv.id, ...data, lastActivityAt: new Date() } });
    await this.changed(tx, row);
  }

  /** The products chosen that an open order of the conversation does not already hold (« merci » after the order repeats its cart). */
  private async notOrdered(tx: Tx, conv: Conv, chosen: ChosenItem[]): Promise<ChosenItem[]> {
    if (!chosen.length) return [];
    const held = await tx.orderItem.findMany({ where: { order: { conversationId: conv.id, status: { in: OPEN_ORDER } } }, select: { productId: true, variantId: true, quantity: true } });
    return chosen.filter((c) => !held.some((h) => h.productId === c.productId && (!c.variantId || h.variantId === c.variantId) && h.quantity === (c.quantity ?? h.quantity)));
  }

  private async named(tx: Tx, items: RawItem[]): Promise<UnfinishedOrderItem[]> {
    if (!items.length) return [];
    const products = await tx.product.findMany({ where: { id: { in: items.map((x) => x.productId).filter((id) => /^[0-9a-f-]{36}$/i.test(id)) } }, select: { id: true, name: true, variants: { select: { id: true, name: true } } } });
    return items.flatMap((x) => {
      const p = products.find((y) => y.id === x.productId);
      const v = x.variantId ? p?.variants.find((y) => y.id === x.variantId) : undefined;
      return p ? [{ ...x, variantId: v?.id ?? null, name: p.name, variantName: v?.name ?? null }] : [];
    });
  }

  /**
   * An order was created (AI, team, API, import): the rows of its conversation, client or number are closed with it — with « per_request »,
   * of several open rows of one conversation, those of the products it holds (`answeredByOrder`).
   */
  async ordered(tx: Tx, order: Pick<Order, 'id' | 'workspaceId' | 'conversationId' | 'clientId' | 'clientPhone' | 'orderedAt'>, productIds: string[]): Promise<void> {
    const or: Prisma.UnfinishedOrderWhereInput[] = [{ conversation: { clientId: order.clientId } }, ...(order.conversationId ? [{ conversationId: order.conversationId }] : []), ...(order.clientPhone ? [{ phone: order.clientPhone }] : [])];
    // an imported order of last month does not answer a request of today
    const rows = await tx.unfinishedOrder.findMany({ where: { status: 'open', OR: or, createdAt: { lte: new Date(order.orderedAt.getTime() + 60_000) } } });
    // « per_request »: a conversation may hold several open rows — the order closes the request(s) it answers, the others stay as they are
    const several = rows.length > new Set(rows.map((u) => u.conversationId)).size && (await this.perRequest(tx, order.workspaceId));
    const answered = several ? answeredByOrder(rows.map((u) => ({ u, conversationId: u.conversationId, createdAt: u.createdAt, items: itemsOf(u) })), productIds).map((x) => x.u) : rows;
    for (const u of answered) {
      const left = leftAfterOrder(itemsOf(u), productIds);
      if (left.length) {
        await tx.unfinishedOrder.update({ where: { id: u.id }, data: { items: left as unknown as Prisma.InputJsonValue, reason: 'out_of_stock', recapShownAt: null } });
        await this.changed(tx, u);
      } else await this.close(tx, u, { status: 'ordered', orderId: order.id });
    }
  }

  // --- the list (`orders.read` / `orders.write`) ---------------------------------------------------------------------------
  private present(u: Row, now = Date.now(), past?: Later | null): UnfinishedOrderView {
    const mask = impersonating();
    const client = u.conversation.client;
    const who = identityOf(u, past);
    const name = who.name ?? client?.name ?? '';
    const tel = (p: string | null) => (p && mask ? maskPhone(p) : p);
    // « Dernier message »: the customer's last message — of the request itself for a row they are no longer on (`past`)
    const last = past !== undefined ? u.lastActivityAt : (u.conversation.lastCustomerMessageAt ?? u.lastActivityAt);
    return {
      id: u.id,
      reason: u.reason,
      status: u.status,
      live: u.status === 'open' && now - last.getTime() < UNFINISHED_LIVE_MIN * 60_000,
      customer: { name: mask ? maskName(name) : name, phone: tel(who.phone ?? client?.phone ?? null), phone2: tel(who.phone2 ?? client?.phone2 ?? null), wilaya: u.wilaya, commune: u.commune, address: mask ? null : u.address },
      clientId: u.conversation.clientId,
      conversationId: u.conversationId,
      channel: u.conversation.channel ? channelRef(u.conversation.channel) : null,
      items: itemsOf(u),
      recapShown: !!u.recapShownAt,
      order: u.order,
      closedBy: u.closedBy,
      closedAt: u.closedAt?.toISOString() ?? null,
      lastActivityAt: last.toISOString(),
      createdAt: u.createdAt.toISOString(),
    };
  }

  /**
   * « per_request »: the open rows the customer is no longer on — a newer request of the same conversation is open, or they wrote
   * again after the 6 h of silence. Two rows of one customer then read apart: each has its own products, reason and date, and only
   * the request in progress is « En discussion ». The value is the newest open row of the conversation when there is one: the older
   * row is not rewritten, but it is shown (and its order form filled) with the name and the number the customer gave since — the
   * same customer under the same name on both rows, and a product that was missing can still be called back. Always empty with
   * « per_conversation » (the rows read as before).
   */
  private async past(rows: Row[]): Promise<Map<string, Later | null>> {
    const out = new Map<string, Later | null>();
    const open = rows.filter((u) => u.status === 'open');
    if (!open.length || !(await this.perRequest(prisma, open[0]!.workspaceId))) return out;
    const all = await prisma.unfinishedOrder.findMany({ where: { status: 'open', conversationId: { in: [...new Set(open.map((u) => u.conversationId))] } }, orderBy: { createdAt: 'desc' }, select: { conversationId: true, createdAt: true, name: true, phone: true, phone2: true } });
    for (const u of open) {
      const newest = all.find((o) => o.conversationId === u.conversationId);
      const later = newest && newest.createdAt.getTime() > u.createdAt.getTime() ? newest : null;
      if (later || (u.conversation.lastCustomerMessageAt && silentTooLong(u.lastActivityAt, u.conversation.lastCustomerMessageAt))) out.set(u.id, later);
    }
    return out;
  }
  private async views(rows: Row[]): Promise<UnfinishedOrderView[]> {
    const past = await this.past(rows);
    const now = Date.now();
    return rows.map((u) => this.present(u, now, past.get(u.id)));
  }

  async list(q: UnfinishedOrdersQuery): Promise<Page<UnfinishedOrderView>> {
    const and: Prisma.UnfinishedOrderWhereInput[] = [{ status: q.status === 'open' ? 'open' : { not: 'open' } }, { conversation: { deletedAt: null } }];
    if (q.reason) and.push({ reason: q.reason });
    if (q.q) {
      // `%` and `_` are characters here, not wildcards (Prisma passes them to ILIKE as they are)
      const said = q.q.replace(/[\\%_]/g, (m) => `\\${m}`);
      const text = { contains: said, mode: 'insensitive' as const };
      const digits = q.q.replace(/\D/g, '');
      // a product asked for (« sac cuir »): the names are kept in the row
      const asked = await prisma.$queryRaw<{ id: string }[]>`SELECT u."id" FROM "UnfinishedOrder" u WHERE u."workspaceId" = ${TenantContext.get()?.workspaceId}::uuid
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(u."items") x WHERE f_unaccent(x->>'name') ILIKE f_unaccent(${`%${said}%`})) ORDER BY u."lastActivityAt" DESC LIMIT 1000`;
      // « À traiter »: an older row shows the name and the number of the newest open row of its conversation (`past`) — it is found by them too
      const shown = (w: Prisma.UnfinishedOrderWhereInput): Prisma.UnfinishedOrderWhereInput[] => (q.status === 'open' ? [{ conversation: { unfinished: { some: { status: 'open', ...w } } } }] : []);
      and.push({ OR: [{ id: { in: asked.map((x) => x.id) } }, { name: text }, ...shown({ name: text }), { conversation: { client: { name: text } } }, ...(digits.length >= 3 ? [{ phone: { contains: digits } }, { phone2: { contains: digits } }, ...shown({ OR: [{ phone: { contains: digits } }, { phone2: { contains: digits } }] }), { conversation: { client: { phone: { contains: digits } } } }] : [])] });
    }
    const where = { AND: and };
    const [rows, total] = await Promise.all([
      prisma.unfinishedOrder.findMany({ where, include, orderBy: q.status === 'open' ? [{ lastActivityAt: 'desc' }, { id: 'desc' }] : [{ closedAt: 'desc' }, { id: 'desc' }], ...toSkipTake(q) }),
      prisma.unfinishedOrder.count({ where }),
    ]);
    return page(await this.views(rows), total, q);
  }

  async stats(): Promise<UnfinishedOrdersStats> {
    const rows = await prisma.unfinishedOrder.groupBy({ by: ['status', 'reason'], where: { conversation: { deletedAt: null } }, _count: { _all: true } });
    const open = (reason?: UnfinishedOrder['reason']) => rows.filter((r) => r.status === 'open' && (!reason || r.reason === reason)).reduce((n, r) => n + r._count._all, 0);
    return { open: open(), contact: open('contact'), cart: open('cart'), out_of_stock: open('out_of_stock'), closed: rows.filter((r) => r.status !== 'open').reduce((n, r) => n + r._count._all, 0) };
  }

  private async row(id: string): Promise<Row> {
    const u = await prisma.unfinishedOrder.findFirst({ where: { id }, include });
    if (!u) throw notFound();
    return u;
  }

  /**
   * « Marquer comme traitée » / « Remettre à traiter ». Idempotent; a row closed by an order stays closed. « per_conversation »: one
   * open row per conversation (reopening next to another open row is a conflict); « per_request »: a conversation may hold several.
   */
  async handle(id: string, done: boolean): Promise<UnfinishedOrderView> {
    const u = await this.row(id);
    const view = async (r: Row) => (await this.views([r]))[0]!;
    if (u.status === 'ordered') {
      if (done) return view(u);
      throw new AppException('CONFLICT');
    }
    if ((u.status === 'open') === !done) return view(u);
    await prisma.$transaction(async (db) => {
      const tx = db as Tx;
      await tx.$queryRaw`SELECT "id" FROM "Conversation" WHERE "id" = ${u.conversationId}::uuid FOR UPDATE`;
      if (!done && (await this.open(tx, u.conversationId)) && !(await this.perRequest(tx, u.workspaceId))) throw new AppException('CONFLICT');
      await tx.unfinishedOrder.update({ where: { id }, data: done ? { status: 'dismissed', closedAt: new Date(), closedById: viewerUserId() ?? null } : { status: 'open', closedAt: null, closedById: null } });
      await this.changed(tx, u);
    });
    return view(await this.row(id));
  }

  /** « Créer la commande »: the new-order form filled with what the customer gave (nothing is written). */
  async draft(id: string): Promise<OrderDraft> {
    const u = await this.row(id);
    const client = u.conversation.client;
    // « per_request »: an older row of the conversation is filled with the name and the number the customer gave since
    const who = identityOf(u, (await this.past([u])).get(u.id));
    const phone = who.phone ?? client?.phone ?? '';
    // a card without a number, or a number its card does not have: the form starts from what the customer wrote, with the name of their profile
    const card = !!u.conversation.clientId && !!client && !client.isPlaceholder && !!client.phone && (!who.phone || client.phone === who.phone);
    const [wilayas, products] = await Promise.all([
      u.wilaya ? prisma.wilaya.findMany() : [],
      prisma.product.findMany({ where: { id: { in: itemsOf(u).map((i) => i.productId) }, deletedAt: null, isActive: true }, select: { id: true, price: true, variants: { where: { deletedAt: null, isActive: true }, select: { id: true, price: true } } } }),
    ]);
    const wilaya = u.wilaya ? matchWilaya(wilayas, u.wilaya) : null;
    const communes = wilaya && u.commune ? await prisma.commune.findMany({ where: { wilayaId: wilaya.id }, select: { id: true, nameFr: true, nameAr: true } }) : [];
    const commune = communes.find((c) => [c.nameFr, c.nameAr].some((n) => fold(n) === fold(u.commune!)));
    return {
      client: card ? { id: u.conversation.clientId! } : { name: who.name ?? (client && !isGenericName(client.name) ? client.name : ''), phone, phone2: who.phone2 },
      items: itemsOf(u).flatMap((i) => {
        const p = products.find((x) => x.id === i.productId);
        const v = i.variantId ? p?.variants.find((x) => x.id === i.variantId) : undefined;
        return p ? [{ productId: p.id, variantId: v?.id ?? null, quantity: i.quantity, unitPrice: v?.price ?? p.price }] : [];
      }),
      delivery: wilaya ? { wilayaId: wilaya.id, communeId: commune?.id ?? null, communeText: commune ? null : u.commune, isStopdesk: false, stopdeskId: null, address: u.address } : null,
      paymentMethod: 'cash',
      status: 'new',
      conversationId: u.conversationId,
      // a wilaya the shop's list does not know stays readable for the team
      notes: !wilaya && (u.wilaya || u.commune || u.address) ? [u.wilaya, u.commune, u.address].filter(Boolean).join(', ') : null,
    } as OrderDraft;
  }
}
