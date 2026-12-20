// Helpers of the scripted server lane (ai-scripted.wf.spec.ts): a shop per case, a chat that keeps the whole exchange as the customer
// saw it, and the clocks moved back for the timed messages. Test code only — nothing here changes the product.
import { RoutingService } from '../../src/modules/ai/routing.service';
import type { FakeScript } from '../../src/modules/ai/provider/fake-ai.gateway';
import { asOwner, type Actor } from '../support/actors';
import type { TestApp } from '../support/app';
import { connectedPage, newSender, receive } from '../support/m3';
import { answer, db, fakeAi, linkedAgent, outMessages, runsOf, textRoute } from '../support/m4';
import { seedFees } from '../support/m5';

export type Shop = { owner: Actor; page: Awaited<ReturnType<typeof connectedPage>>; agent: Awaited<ReturnType<typeof linkedAgent>>; fee: { home: number; office: number } };

/** A new shop: owner, the default fee grid, one Facebook page, one active agent on it. `fee` = the grid row of Alger (wilaya 16). */
export const openShop = async (app: TestApp, agentOver: Record<string, unknown> = {}): Promise<Shop> => {
  const owner = await asOwner(app);
  await seedFees(app, owner.workspaceId);
  const page = await connectedPage(owner, app);
  const agent = await linkedAgent(owner.workspaceId, [page.id], agentOver as never);
  const rule = await db.deliveryFeeRule.findFirstOrThrow({ where: { workspaceId: owner.workspaceId, wilayaId: 16 } });
  return { owner, page, agent, fee: { home: rule.homePrice, office: rule.stopdeskPrice } };
};

export const resetAi = async (app: TestApp) => {
  fakeAi(app).reset();
  const route = await textRoute();
  const routing = app.app.get(RoutingService);
  await routing.resetBreaker(route.primaryModelId);
  if (route.fallbackModelId) await routing.resetBreaker(route.fallbackModelId);
};

type Out = Awaited<ReturnType<typeof outMessages>>[number];
export type Turn = {
  /** the AI run of this turn (null: the server answered without any run — a rating, a paused thread) */
  run: Awaited<ReturnType<typeof runsOf>>[number] | null;
  calls: { name: string; args: any; result: any }[];
  /**
   * the server's answer to the order tool of the turn — the last create_order, else the last cancel_order, else the last lookup_order,
   * else the last call (after a refused create_order the server may run quote_delivery itself: that one is not the answer read here)
   */
  result: any;
  /** the last text the AI author sent in this turn ('' when none) */
  text: string;
  /** every message the customer received in this turn, in order */
  sent: Out[];
  /** how many times the (fake) model was called in this turn */
  modelCalls: number;
};

const templateOf = (m: Out) => (m.payload as { templateKey?: string } | null)?.templateKey ?? null;
const describe = (m: Out): string => {
  if (m.type === 'product_cards') return `[product cards: ${(((m.payload as { cards?: { name?: string }[] } | null)?.cards ?? []).map((c) => c.name).join(', '))}]`;
  const buttons = (m.payload as { quickReplyButtons?: { title: string }[] } | null)?.quickReplyButtons;
  return `${m.text ?? `[${m.type}]`}${buttons?.length ? `\n      [buttons: ${buttons.map((b) => b.title).join(' | ')}]` : ''}`;
};
const who = (m: Out) => (m.author === 'ai' ? 'SHOP (AI agent)' : m.author === 'system' ? `SHOP (automatic message${templateOf(m) ? ` « ${templateOf(m)} »` : ''})` : 'SHOP (team)');

/** One customer and their conversation with the page: every line is kept in order, as the customer saw it. */
export class Chat {
  readonly lines: string[] = [];
  conversationId = '';
  private readonly seen = new Set<string>();
  private runs = 0;
  constructor(private readonly app: TestApp, private readonly s: Shop, readonly sender = newSender()) {}

  /** The customer writes; `steps` = the scripted decisions of the model for this turn (tool calls, then its sentence). */
  async say(text: string, steps: FakeScript[] = [], extra: Record<string, unknown> = {}): Promise<Turn> {
    await resetAi(this.app);
    if (steps.length) fakeAi(this.app).script('reply', ...steps);
    this.lines.push(`CUSTOMER: ${text}`);
    const { conversation } = await receive(this.app, this.s.page, this.sender, { text, ...extra });
    this.conversationId = conversation.id;
    await answer(this.app, this.s.owner.workspaceId, conversation.id);
    const modelCalls = fakeAi(this.app).callsOf('reply').length;
    const runs = await runsOf(conversation.id);
    const run = runs.length > this.runs ? runs.at(-1)! : null;
    this.runs = runs.length;
    const sent = await this.sync();
    await resetAi(this.app);
    const calls = (run?.toolCalls ?? []).map((c) => ({ name: c.name, args: c.args as any, result: c.result as any }));
    const main = ['create_order', 'cancel_order', 'lookup_order'].map((n) => calls.filter((c) => c.name === n).at(-1)).find(Boolean) ?? calls.at(-1);
    return { run, calls, result: main?.result, text: sent.filter((m) => m.author === 'ai' && m.type === 'text').at(-1)?.text ?? '', sent, modelCalls };
  }

  /** What the customer received since the last look (after a scheduler run, a status change by the shop…). */
  async sync(note?: string): Promise<Out[]> {
    if (note) this.lines.push(`      (${note})`);
    if (!this.conversationId) return [];
    const fresh = (await outMessages(this.conversationId)).filter((m) => !this.seen.has(m.id));
    const visible = fresh.filter((m) => m.type !== 'system');
    for (const m of fresh) this.seen.add(m.id);
    for (const m of visible) this.lines.push(`${who(m)}: ${describe(m)}`);
    return visible;
  }

  note(text: string) {
    this.lines.push(`      (${text})`);
  }
  transcript(): string {
    return `${this.lines.join('\n')}\n`;
  }
  conversation() {
    return db.conversation.findUniqueOrThrow({ where: { id: this.conversationId } });
  }

  /**
   * Time passes: the conversation's clocks go back by `ms` — the customer's last message, the page's last message, the recap, the
   * automatic texts already sent, and the order tool calls of the conversation (their 2-hour draft lifetime).
   */
  async age(ms: number): Promise<void> {
    const c = await this.conversation();
    const back = (d: Date | null) => (d ? new Date(d.getTime() - ms) : d);
    const iso = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(Date.parse(v) - ms).toISOString() : v);
    const ctx = { ...((c.context ?? {}) as Record<string, any>) };
    if (ctx.cart && typeof ctx.cart === 'object') ctx.cart = { ...ctx.cart, recapShownAt: iso(ctx.cart.recapShownAt), updatedAt: iso(ctx.cart.updatedAt) };
    if (ctx.lastSystemTextAt && typeof ctx.lastSystemTextAt === 'object') ctx.lastSystemTextAt = Object.fromEntries(Object.entries(ctx.lastSystemTextAt).map(([k, v]) => [k, iso(v)]));
    await db.conversation.update({ where: { id: c.id }, data: { lastCustomerMessageAt: back(c.lastCustomerMessageAt), lastMessageAt: back(c.lastMessageAt), context: ctx } });
    await db.$executeRaw`UPDATE "Message" SET "createdAt" = "createdAt" - (${ms} * interval '1 millisecond') WHERE "conversationId" = ${c.id}::uuid`;
    await db.$executeRaw`UPDATE "AiToolCall" SET "executedAt" = "executedAt" - (${ms} * interval '1 millisecond') WHERE "executedAt" IS NOT NULL AND "aiRunId" IN (SELECT "id" FROM "AiRun" WHERE "conversationId" = ${c.id}::uuid)`;
    await db.$executeRaw`UPDATE "AiRun" SET "startedAt" = "startedAt" - (${ms} * interval '1 millisecond') WHERE "conversationId" = ${c.id}::uuid`;
    await db.$executeRaw`UPDATE "UnfinishedOrder" SET "createdAt" = "createdAt" - (${ms} * interval '1 millisecond'), "lastActivityAt" = "lastActivityAt" - (${ms} * interval '1 millisecond'), "recapShownAt" = "recapShownAt" - (${ms} * interval '1 millisecond') WHERE "conversationId" = ${c.id}::uuid`;
    await db.$executeRaw`UPDATE "Order" SET "orderedAt" = "orderedAt" - (${ms} * interval '1 millisecond'), "createdAt" = "createdAt" - (${ms} * interval '1 millisecond') WHERE "conversationId" = ${c.id}::uuid`;
    const h = ms / 3_600_000;
    this.lines.push(`      (… ${h >= 1 ? `${Math.round(h * 100) / 100} h` : `${Math.round(ms / 60_000)} min`} pass, the customer writes nothing …)`);
  }
}

export const MIN = 60_000;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;
