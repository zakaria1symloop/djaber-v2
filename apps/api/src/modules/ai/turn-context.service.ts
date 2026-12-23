// What a turn needs besides the conversation: the agent's knowledge (FAQ, catalogue slice), the workspace texts and the
// model the platform routes this agent to (R-H). Shared by the reply job and the playground so both build the same prompt.
import { Injectable } from '@nestjs/common';
import { completeShopOptions, isPhoneDz, normalizePhoneDz, type AppLocale } from '@djaber/shared';
import { DEFAULT_SYSTEM_MESSAGES, prisma, TenantContext, type Agent } from '@djaber/db';
import { platformInstructionsOfTurn } from '../backoffice/ai/platform-instructions';
import { CatalogueService } from './catalogue.service';
import { formalArabic, systemLocale, type AiLanguage } from './language';
import { isOutOfHours, promptAgentOf } from './prompt/prompt-builder';
import type { PromptContext } from './prompt/prompt.types';
import { RoutingService, type RoutedModel } from './routing.service';

export type TurnContext = { prompt: Omit<PromptContext, 'descriptionMax'>; model: RoutedModel; temperature: number; maxTokens: number };

type KnownClient = { name: string; phone: string | null; phone2: string | null; isPlaceholder: boolean; addresses: { address: string | null; communeText: string | null; wilaya: { nameFr: string }; commune: { nameFr: string } | null }[] } | null;
/**
 * A4 (tester report 2026-10-20: details asked again after the conversation resumed): the client record of the conversation
 * (its name unless it is the generic « FB/IG User ·… », its phones, its last address) completed by what the customer gave
 * in the conversation (`context.customer`, which wins: it is the newest).
 */
export const knownCustomer = (c: KnownClient, said: PromptContext['customer']): PromptContext['customer'] => {
  const a = c?.addresses[0];
  const record: NonNullable<PromptContext['customer']> = {
    ...(c && !/^(FB|IG) User ·/.test(c.name) ? { name: c.name } : {}),
    ...(c?.phone ? { phone: c.phone } : {}),
    ...(c?.phone2 ? { phone2: c.phone2 } : {}),
    ...(a ? { wilaya: a.wilaya.nameFr, ...(a.commune?.nameFr || a.communeText ? { commune: a.commune?.nameFr ?? a.communeText ?? undefined } : {}), ...(a.address ? { address: a.address } : {}) } : {}),
  };
  const out = { ...record, ...Object.fromEntries(Object.entries(said ?? {}).filter(([, v]) => typeof v === 'string' && v.trim())) };
  return Object.keys(out).length ? out : null;
};

/**
 * UX-137 (03/12): a phone the customer gave that belongs to ANOTHER client of the shop (a number typed to look for someone
 * else's order, 01/12) is not theirs — it came back two days later as « الهاتف: 0554… » in the recap of their own order. The
 * conversation's client keeps its own phones; any other client's phone is left out (the agent asks for the number instead).
 */
export async function foreignPhones(clientId: string | null | undefined, phones: (string | null | undefined)[]): Promise<Set<string>> {
  const asked = [...new Set(phones.map((p) => (p ? normalizePhoneDz(p) : null)).filter((p): p is string => !!p && isPhoneDz(p)))];
  if (!asked.length) return new Set();
  const others = await prisma.client.findMany({
    where: { deletedAt: null, ...(clientId ? { id: { not: clientId } } : {}), OR: [{ phone: { in: asked } }, { phone2: { in: asked } }] },
    select: { phone: true, phone2: true },
    take: 20,
  });
  const own = clientId ? await prisma.client.findFirst({ where: { id: clientId }, select: { phone: true, phone2: true } }) : null;
  const mine = new Set([own?.phone, own?.phone2].filter((p): p is string => !!p).map(normalizePhoneDz));
  return new Set(asked.filter((p) => !mine.has(p) && others.some((o) => [o.phone, o.phone2].some((x) => x && normalizePhoneDz(x) === p))));
}

/** What the customer said, without a phone that belongs to another client (UX-137). */
export const withoutForeignPhones = (said: PromptContext['customer'], foreign: Set<string>): PromptContext['customer'] => {
  if (!said || !foreign.size) return said;
  const out = { ...said };
  for (const k of ['phone', 'phone2'] as const) if (out[k] && foreign.has(normalizePhoneDz(out[k]!))) delete out[k];
  return Object.keys(out).length ? out : null;
};

@Injectable()
export class TurnContextService {
  constructor(
    private readonly catalogue: CatalogueService,
    private readonly routing: RoutingService,
  ) {}

  /**
   * The agent's model when it is still usable, else the text route's current model — written back to `Agent.modelId`
   * (04-ai-pipeline §6; the merchant only sees a read-only badge).
   */
  async modelOf(agent: Pick<Agent, 'id' | 'modelId'>): Promise<RoutedModel> {
    const route = await this.routing.route('text');
    const usable = [route.primary, ...(route.fallback ? [route.fallback] : [])];
    const own = usable.find((m) => m.id === agent.modelId && m.supportsTools);
    if (own && !(await this.routing.isOpen(own.id))) return own;
    const next = route.failoverActive && route.fallback ? route.fallback : route.primary;
    if (next.id !== agent.modelId) await prisma.agent.updateMany({ where: { id: agent.id }, data: { modelId: next.id } });
    return next;
  }

  async load(agent: Agent, o: { text: string; lastProductIds?: string[]; lang: AiLanguage; forcedLanguage?: boolean; unclearStreak?: number; now?: Date; clientId?: string | null; customer?: PromptContext['customer']; chosen?: PromptContext['chosen'] }): Promise<TurnContext> {
    const now = o.now ?? new Date();
    const [ws, faqs, catalogue, model, client, foreign] = await Promise.all([
      prisma.workspace.findUniqueOrThrow({ where: { id: TenantContext.workspaceId() }, select: { name: true, locale: true, freeDeliveryThreshold: true, systemMessages: true, options: true, senderWilaya: { select: { nameFr: true } } } }),
      prisma.agentFaq.findMany({ where: { agentId: agent.id, isActive: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], select: { question: true, answer: true } }),
      // the chosen products stay in the slice (CURRENT ORDER names them)
      this.catalogue.slice(agent, { text: o.text, lastProductIds: [...new Set([...(o.chosen ?? []).map((c) => c.productId), ...(o.lastProductIds ?? [])])] }),
      this.modelOf(agent),
      o.clientId ? prisma.client.findFirst({ where: { id: o.clientId, deletedAt: null }, select: { name: true, phone: true, phone2: true, isPlaceholder: true, addresses: { orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }], take: 1, select: { address: true, communeText: true, wilaya: { select: { nameFr: true } }, commune: { select: { nameFr: true } } } } } }) : null,
      foreignPhones(o.clientId, [o.customer?.phone, o.customer?.phone2]),
    ]);
    const a = promptAgentOf(agent);
    // a text the workspace never customised falls back to the platform default (D43), like the texts sent by the messaging module
    const stored = (ws.systemMessages ?? {}) as Record<string, Record<string, string>>;
    const systemMessages = Object.fromEntries(Object.entries(DEFAULT_SYSTEM_MESSAGES).map(([k, d]) => [k, { ...d, ...(stored[k] ?? {}) }])) as Record<string, Record<string, string>>;
    return {
      prompt: {
        agent: a,
        // shop options (owner decision 21/12/2026): the shop's choices, complete, for the prompt, the tools and the server texts of this turn
        workspace: { name: ws.name, freeDeliveryThreshold: ws.freeDeliveryThreshold, senderWilaya: ws.senderWilaya?.nameFr ?? null, systemMessages, options: completeShopOptions(ws.options) },
        faqs: faqs.filter((f) => f.answer.trim()),
        catalogue,
        lang: o.lang,
        ...(o.lang === 'ar' && !o.forcedLanguage && formalArabic(o.text) ? { formalArabic: true } : {}),
        ...(o.forcedLanguage ? { forcedLanguage: true } : {}),
        // journey retest R2-5: an arabizi customer of a darija shop gets the Arabic system texts
        locale: systemLocale(o.lang, ws.locale as AppLocale, agent.defaultLanguage),
        now,
        outOfHours: isOutOfHours(a.businessHours, now),
        unclearStreak: o.unclearStreak ?? 0,
        customer: knownCustomer(client, withoutForeignPhones(o.customer, foreign)),
        chosen: o.chosen ?? null,
        // back office V3 (spec 15 §5.6): Djaber's general instructions (cached read; nothing added when there are none)
        ...(await platformInstructionsOfTurn()),
      },
      model,
      temperature: Number(agent.temperature),
      maxTokens: agent.maxTokens,
    };
  }
}
