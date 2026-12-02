// Emits to Socket.IO rooms from any process (API or worker) through Redis pub/sub.
import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { MEMBER_SECTIONS, type MemberSection } from '@djaber/shared';
import { Emitter } from '@socket.io/redis-emitter';
import Redis from 'ioredis';
import { ConfigService } from '../config/config.service';

/** Section of a workspace event: a member to whom the Owner hid it does not receive the event (its payload holds the row). */
const EVENT_SECTION: Record<string, MemberSection> = { conversation: 'inbox', message: 'inbox', order: 'orders', shipment: 'delivery', cash: 'gds' };
/** Room of the sockets to which a section of the workspace room is hidden (joined at connection — ws.gateway). */
export const hiddenRoom = (room: string, section: string) => `${room}:hidden:${section}`;
export const eventSection = (event: string): MemberSection | null => EVENT_SECTION[event.split('.')[0] ?? ''] ?? null;

@Injectable()
export class WsEmitter implements OnModuleDestroy {
  private readonly redis: Redis;
  private readonly emitter: Emitter;
  constructor(config: ConfigService) {
    this.redis = new Redis(config.get('REDIS_URL'), { maxRetriesPerRequest: null });
    this.emitter = new Emitter(this.redis);
  }
  emit(room: string, event: string, payload: unknown) {
    const ns = this.emitter.of('/ws');
    const section = room.startsWith('ws:') ? eventSection(event) : null;
    (section ? ns.to(room).except(hiddenRoom(room, section)) : ns.to(room)).emit(event, payload);
    if (event === 'member.updated' && room.startsWith('ws:')) this.sections(room, payload);
  }
  /** « Accès par section » changed: the member's open sockets follow at once. */
  private sections(room: string, payload: unknown) {
    const m = (payload as { membership?: { userId?: string; hiddenSections?: string[] } } | null)?.membership;
    if (!m?.userId || !m.hiddenSections) return;
    const sockets = this.emitter.of('/ws').in(`user:${m.userId}`);
    for (const s of MEMBER_SECTIONS) {
      if (m.hiddenSections.includes(s)) sockets.socketsJoin(hiddenRoom(room, s));
      else sockets.socketsLeave(hiddenRoom(room, s));
    }
  }
  async onModuleDestroy() {
    await this.redis.quit().catch(() => undefined);
  }
}
