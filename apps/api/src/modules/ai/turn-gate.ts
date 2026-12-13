// MSG-05 / CDC §13.1 (« réponse IA < 3 s », PV-DJABER-02 D2; client rows 4 / 27): the AI starts while the customer may still be writing.
// The gate keeps the promise of the agent's « délai de réponse »: nothing is sent, ordered, cancelled or handed over before the window is
// over, and a message received meanwhile sends the turn back to the start, with every message.
import { BatchingService } from '../messaging/batching.service';

/** Thrown by a tool of a turn the customer has overtaken; nothing was done. */
export class SupersededTurn extends Error {
  constructor() {
    super('superseded');
  }
}
const POLL_MS = 100;

export class TurnGate {
  private state: 'open' | 'go' | 'again' = 'open';
  private timer: NodeJS.Timeout | null = null;
  private opening: Promise<boolean> | null = null;
  private fire!: () => void;
  /** resolves when the customer wrote again before anything was sent or done */
  readonly superseded = new Promise<'again'>((r) => (this.fire = () => r('again')));

  /** `known`: the messages this turn answers. `last`: no more restart — what comes now is answered by its own job. */
  constructor(
    private readonly batching: Pick<BatchingService, 'joined' | 'forget' | 'commit' | 'windowLeft'>,
    private readonly conversationId: string,
    private readonly known: ReadonlySet<string>,
    private readonly last = false,
  ) {
    if (!last) this.watch();
  }

  private watch() {
    this.timer = setTimeout(() => {
      void this.batching
        .joined(this.conversationId)
        .then((ids) => this.seen(ids))
        .catch(() => undefined)
        .finally(() => {
          if (this.state === 'open') this.watch();
        });
    }, POLL_MS);
    this.timer.unref?.();
  }

  private seen(ids: readonly string[]) {
    if (this.state !== 'open' || !ids.some((id) => !this.known.has(id))) return;
    this.state = 'again';
    this.stop();
    this.fire();
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  get stale() {
    return this.state === 'again';
  }

  /** Waits for the end of the window; true once — and for all — the turn may act. */
  pass(): Promise<boolean> {
    return (this.opening ??= this.open());
  }

  private async open(): Promise<boolean> {
    while (this.state === 'open') {
      const left = await this.batching.windowLeft(this.conversationId);
      if (left > 0) {
        await new Promise((r) => setTimeout(r, Math.min(left, POLL_MS)));
        continue;
      }
      if (this.last) {
        this.state = 'go';
        break;
      }
      const ids = await this.batching.commit(this.conversationId);
      if (!ids.length) {
        if (this.state === 'open') this.state = 'go';
        break;
      }
      this.seen(ids);
      if (this.state === 'open') await this.batching.forget(this.conversationId, ids); // already in this turn
    }
    this.stop();
    return this.state === 'go';
  }
}
