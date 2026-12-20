// MSG-05 / 04 §5 "Batching" — the hook the AI pipeline of M4 consumes. Customer messages of one conversation that arrive
// inside the agent's response window are answered together: one delayed `ai-reply / reply` job per conversation
// (job id `ai:<conversationId>`), whose delay is pushed back by every new message.
// CDC §13.1 (« réponse IA < 3 s », PV-DJABER-02 D2; client rows 4 / 27): a text message that can be answered starts its job at once (`early`);
// the job holds its answer until the window is over (`ai/turn-gate.ts`). A message that arrives meanwhile joins the turn, which starts
// again with it. Once the turn has answered or acted (`commit`), a new message opens the next batch: it gets a follow-up job
// (`ai:<conversationId>:next`) so it is never left unanswered. Without an `ai-reply / reply` processor nothing is scheduled.
import { Injectable } from '@nestjs/common';
import { ProcessorRegistry } from '../../core/queue/processor.registry';
import { jobId, QueueService } from '../../core/queue/queue.service';
import { RedisService } from '../../core/redis/redis.provider';

/** D33 abuse guard thresholds. */
export const BURST_PER_MINUTE = 20;
export const FLOOD_PER_10_MIN = 50;
export const BURST_WINDOW_SEC = 10;
/** After a message arrives the agent still waits this long for a second one sent right behind it. */
export const MIN_WINDOW_MS = 1000;
/**
 * The agent's « délai de réponse » runs from the moment the CUSTOMER sent the message, not from the moment Djaber received it
 * (client list L4 / L27, Houssem live 24/11: Facebook takes 1.5–2 s to deliver a message, and the 3 s were counted on top — replies
 * at 8–11 s). The time already spent in transit is taken off the wait, down to `MIN_WINDOW_MS`.
 */
export const replyWaitMs = (delaySec: number, sentAt: Date | null | undefined, now: number): number => {
  const full = delaySec * 1000;
  if (!sentAt) return full;
  const inTransit = Math.max(0, now - sentAt.getTime());
  return Math.max(Math.min(full, MIN_WINDOW_MS), full - inTransit);
};
/** A running turn that has not answered yet: `open` while it can still take messages, `joined` those received since, `until` the window's end. */
const turnKeys = (conversationId: string) => ({ open: `turn:${conversationId}:open`, joined: `turn:${conversationId}:joined`, until: `turn:${conversationId}:until` });
/** Longer than a run and its retries (10 s apart): a crashed turn stops taking messages after this. */
const TURN_TTL_MS = 120_000;
const JOIN = `if redis.call('EXISTS', KEYS[1]) == 0 then return 0 end
redis.call('RPUSH', KEYS[2], ARGV[1])
redis.call('PEXPIRE', KEYS[2], ARGV[2])
return 1`;
const COMMIT = `local ids = redis.call('LRANGE', KEYS[2], 0, -1)
if #ids == 0 then redis.call('DEL', KEYS[1]) end
return ids`;
const END = `local ids = redis.call('LRANGE', KEYS[2], 0, -1)
redis.call('DEL', KEYS[1], KEYS[2])
return ids`;
export type AiReplyJob = { workspaceId: string; conversationId: string; batchKey: string; scheduledFor: string };

@Injectable()
export class BatchingService {
  constructor(
    private readonly registry: ProcessorRegistry,
    private readonly queue: QueueService,
    private readonly redis: RedisService,
  ) {}

  /** True once an `ai-reply / reply` processor exists (M4). */
  get enabled() {
    return this.registry.handlers.get('ai-reply')?.has('reply') === true;
  }

  /** Counts one inbound message (Redis `abuse:<conversationId>:1m|10m`). */
  async count(conversationId: string): Promise<{ burst: boolean; flood: boolean }> {
    const c = this.redis.client;
    const [m1, m10] = await Promise.all([c.incr(`abuse:${conversationId}:1m`), c.incr(`abuse:${conversationId}:10m`)]);
    if (m1 === 1) await c.expire(`abuse:${conversationId}:1m`, 60);
    if (m10 === 1) await c.expire(`abuse:${conversationId}:10m`, 600);
    return { burst: m1 >= BURST_PER_MINUTE, flood: m10 >= FLOOD_PER_10_MIN };
  }

  /**
   * Schedules (or pushes back) the reply job of a conversation. `batchKey` = id of the first message of the batch: the
   * AI run of M4 is idempotent on it. Returns false while the AI pipeline is not there.
   */
  async schedule(p: { workspaceId: string; conversationId: string; messageId: string; delaySec: number; burst?: boolean; /** when the customer sent it (text messages: the wait runs from then) */ sentAt?: Date | null; /** the AI starts at once (its answer still waits for the window) */ early?: boolean; /** false: never added to a running turn (a voice note: its text comes later) */ join?: boolean }): Promise<boolean> {
    if (!this.enabled) return false;
    const delaySec = p.burst ? Math.max(BURST_WINDOW_SEC, Math.min(60, p.delaySec)) : Math.min(60, Math.max(0, p.delaySec));
    const waitMs = p.burst ? delaySec * 1000 : replyWaitMs(delaySec, p.sentAt, Date.now());
    const turn = turnKeys(p.conversationId);
    if (p.join !== false) {
      await this.redis.client.set(turn.until, String(Date.now() + waitMs), 'PX', TURN_TTL_MS);
      if ((await this.redis.client.eval(JOIN, 2, turn.open, turn.joined, p.messageId, String(TURN_TTL_MS))) === 1) return true;
    }
    const startMs = p.early && !p.burst ? 0 : waitMs;
    const key = `batch:${p.conversationId}`;
    await this.redis.client.set(key, p.messageId, 'EX', 120, 'NX');
    const batchKey = (await this.redis.client.get(key)) ?? p.messageId;
    const data: AiReplyJob = { workspaceId: p.workspaceId, conversationId: p.conversationId, batchKey, scheduledFor: new Date(Date.now() + startMs).toISOString() };
    const running = await this.queue.queue('ai-reply').getJob(jobId(`ai:${p.conversationId}`));
    const active = running ? (await running.getState()) === 'active' : false;
    await this.queue.replaceDelayed('ai-reply', 'reply', data, active ? `ai:${p.conversationId}:next` : `ai:${p.conversationId}`, startMs, { attempts: 3, backoff: { type: 'fixed', delay: 10_000 } });
    return true;
  }

  /** Called by the reply processor when it starts a batch: from now on a new message joins the turn. */
  async close(conversationId: string) {
    await this.redis.client.multi().del(`batch:${conversationId}`).set(turnKeys(conversationId).open, '1', 'PX', TURN_TTL_MS).exec();
  }

  /** The messages that joined the running turn. */
  joined(conversationId: string): Promise<string[]> {
    return this.redis.client.lrange(turnKeys(conversationId).joined, 0, -1);
  }

  /** The turn (re)reads its messages: those that joined before are in the database. */
  async forget(conversationId: string, ids?: readonly string[]) {
    const { joined } = turnKeys(conversationId);
    if (!ids) return void (await this.redis.client.del(joined));
    for (const id of ids) await this.redis.client.lrem(joined, 1, id);
  }

  /** The turn is about to answer or act: no message joins it any more — unless some already did (returned, and it stays open). */
  async commit(conversationId: string): Promise<string[]> {
    const k = turnKeys(conversationId);
    return (await this.redis.client.eval(COMMIT, 2, k.open, k.joined)) as string[];
  }

  /** The turn is over: the messages it could not take. */
  async end(conversationId: string): Promise<string[]> {
    const k = turnKeys(conversationId);
    return (await this.redis.client.eval(END, 2, k.open, k.joined)) as string[];
  }

  /** ms left before the end of the customer's window (0 = over). */
  async windowLeft(conversationId: string): Promise<number> {
    const until = Number(await this.redis.client.get(turnKeys(conversationId).until)) || 0;
    return Math.max(0, until - Date.now());
  }
}
