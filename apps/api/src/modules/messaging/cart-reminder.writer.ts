// PV-DJABER-04 point 7 (choices of Houssem 31/12): when the platform rule says « the AI writes the reminders », the shop's AI
// writes each reminder from the conversation, in the customer's language — one model call on the `text` route (the route of the
// replies), without tools. It never invents a price, a product or a promise: it only brings the customer back to the recap.
// Any failure (provider, empty or unusable answer) returns null and the job sends the shop's / platform text instead.
import { Inject, Injectable, Logger } from '@nestjs/common';
import { prisma, type Tx } from '@djaber/db';
import { AI_GATEWAY, withInput, type AiGateway } from '../ai/provider/ai.gateway';
import { RoutingService } from '../ai/routing.service';
import type { CartReminderKey } from './cart-reminder.service';

/** The longest reminder kept from the model (a Messenger text stays short; a longer answer is cut at a sentence). */
export const AI_REMINDER_MAX = 600;
/** The messages of the conversation the model reads, the last ones. */
const CONTEXT_MESSAGES = 12;

export type AiReminderInput = {
  shop: string;
  /** the language the platform text would be sent in (the customer's last language, else the shop's) */
  language: 'fr' | 'ar' | 'en';
  reminder: 'first' | 'middle' | 'last';
  messages: { from: 'customer' | 'shop'; text: string }[];
};

const REMINDER_OF: Record<CartReminderKey, AiReminderInput['reminder']> = { cartReminder: 'first', cartReminderSecond: 'middle', cartReminderLast: 'last' };

export const AI_REMINDER_SYSTEM = [
  'You write ONE short follow-up message from an online shop to a customer on Messenger or Instagram.',
  'The customer received the summary of their order and did not answer. Remind them kindly that the order waits for their confirmation, and invite them to confirm it or to say what they want to change.',
  "Write in the customer's own language and script, as in the conversation (Algerian darija in Arabic or Latin letters, Arabic, French or English). With no message of the customer, use the language given in the input.",
  'One or two short sentences, friendly, no pressure. Never invent or change a price, a product, a quantity, a discount, a delivery fee or a delay; never promise anything; no link, no phone number, no e-mail.',
  'For the last reminder you may say it is the last one. Answer with the message only: no quotes, no title, no explanation.',
].join('\n');

/** The model's answer made safe to send: one paragraph block, no wrapping quotes, cut at a sentence under the limit; '' when unusable. */
export const cleanAiReminder = (raw: string): string => {
  let t = (raw ?? '').trim();
  // an answer given as the JSON of a reply ({ "reply": "…" }) is read through
  if (t.startsWith('{')) {
    try {
      const o = JSON.parse(t) as { reply?: unknown; text?: unknown; message?: unknown };
      const v = [o.reply, o.text, o.message].find((x) => typeof x === 'string');
      t = typeof v === 'string' ? v.trim() : '';
    } catch {
      return '';
    }
  }
  // braces are the variables of the texts (`{shop}`): a model never writes one
  t = t.replace(/[{}]/g, '').replace(/^["«“'\s]+|["»”'\s]+$/g, '').trim();
  if (!t || /https?:\/\/|www\./i.test(t)) return '';
  if (t.length <= AI_REMINDER_MAX) return t;
  const cut = t.slice(0, AI_REMINDER_MAX);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '), cut.lastIndexOf('؟ '));
  return (end > 40 ? cut.slice(0, end + 1) : cut).trim();
};

@Injectable()
export class CartReminderWriter {
  private readonly log = new Logger(CartReminderWriter.name);
  constructor(
    private readonly routing: RoutingService,
    @Inject(AI_GATEWAY) private readonly gateway: AiGateway,
  ) {}

  /** What the model reads: the shop, the language, which reminder, and the last messages of the conversation (oldest first). */
  async input(tx: Tx | typeof prisma, conversationId: string, key: CartReminderKey, shop: string, language: AiReminderInput['language']): Promise<AiReminderInput> {
    const rows = await tx.message.findMany({ where: { conversationId, text: { not: null } }, orderBy: { createdAt: 'desc' }, take: CONTEXT_MESSAGES, select: { direction: true, text: true } });
    const messages = rows
      .reverse()
      .filter((m) => (m.text ?? '').trim())
      .map((m) => ({ from: m.direction === 'in' ? ('customer' as const) : ('shop' as const), text: m.text!.trim().slice(0, 800) }));
    return { shop, language, reminder: REMINDER_OF[key], messages };
  }

  /** The reminder written by the AI, or null (provider failure, empty or unusable answer). */
  async write(input: AiReminderInput): Promise<string | null> {
    try {
      const r = await this.routing.call('text', (model, timeoutMs) =>
        this.gateway.generate({ model: model.ref, purpose: 'cart_reminder', system: AI_REMINDER_SYSTEM, messages: [{ role: 'user', content: withInput('Write the reminder.', input) }], maxTokens: 300, temperature: 0.4, timeoutMs }),
      );
      const text = cleanAiReminder(r.value.text);
      return text || null;
    } catch (e) {
      this.log.warn({ err: String(e) }, 'cart reminder: the AI could not write it, the shop / platform text is sent');
      return null;
    }
  }
}
