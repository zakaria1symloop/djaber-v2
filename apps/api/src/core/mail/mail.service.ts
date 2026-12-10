// Mail driver: `file` (dev/test — one JSON file per message under MAIL_LOCAL_DIR), `resend` or `smtp`.
import { Injectable, Logger } from '@nestjs/common';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createTransport, type Transporter } from 'nodemailer';
import { ConfigService } from '../config/config.service';
import { fromRepoRoot } from '../config/repo-root';
import { StorageService } from '../storage/storage.service';

export type MailMessage = {
  to: string;
  subject: string;
  html: string;
  text?: string;
  /** template name + params are kept for tests and for the dev mailbox */
  template?: string;
  params?: Record<string, unknown>;
  locale?: string;
  /** files stored by StorageService (M8 scheduled reports); the `file` driver records them, `resend` attaches them */
  attachments?: MailAttachment[];
};
export type MailAttachment = { fileName: string; storageKey: string; mime: string; size?: number };

@Injectable()
export class MailService {
  private readonly log = new Logger(MailService.name);
  constructor(
    private readonly config: ConfigService,
    private readonly storage: StorageService,
  ) {}

  private smtp: Transporter | null = null;
  private transporter(): Transporter {
    const port = this.config.get('SMTP_PORT');
    // UX-115 (08/12): every e-mail opened its own SMTP connection and logged in again; a burst (~100 sends 13:41–13:51) got
    // « 454-4.7.0 Too many login attempts » from Gmail and the e-mail-change link never left. One pooled, logged-in connection
    // (two at most) carries the sends, at most 5 per second.
    this.smtp ??= createTransport({
      pool: true,
      maxConnections: 2,
      maxMessages: 100,
      rateDelta: 1000,
      rateLimit: 5,
      host: this.config.get('SMTP_HOST'),
      port,
      secure: port === 465,
      auth: this.config.get('SMTP_USER') ? { user: this.config.get('SMTP_USER'), pass: this.config.get('SMTP_PASS') } : undefined,
    });
    return this.smtp;
  }

  private get dir() {
    const dir = this.config.get('MAIL_LOCAL_DIR');
    return fromRepoRoot(dir);
  }

  async send(m: MailMessage): Promise<void> {
    if (this.config.get('MAIL_DRIVER') === 'smtp') {
      await this.transporter().sendMail({
        from: this.config.get('MAIL_FROM'),
        to: m.to,
        subject: m.subject,
        html: m.html,
        text: m.text,
        attachments: m.attachments?.length ? await Promise.all(m.attachments.map(async (a) => ({ filename: a.fileName, content: (await this.storage.get(a.storageKey)).body, contentType: a.mime }))) : undefined,
      });
      return;
    }
    if (this.config.get('MAIL_DRIVER') === 'resend') {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.config.get('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: this.config.get('MAIL_FROM'),
          to: m.to,
          subject: m.subject,
          html: m.html,
          text: m.text,
          ...(m.attachments?.length
            ? { attachments: await Promise.all(m.attachments.map(async (a) => ({ filename: a.fileName, content: (await this.storage.get(a.storageKey)).body.toString('base64') }))) }
            : {}),
        }),
      });
      if (!res.ok) throw new Error(`mail provider answered ${res.status}`);
      return;
    }
    await mkdir(this.dir, { recursive: true });
    const name = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`;
    await writeFile(resolve(this.dir, name), JSON.stringify({ ...m, at: new Date().toISOString() }, null, 2));
    this.log.debug({ to: m.to.replace(/^(.).*(@.*)$/, '$1***$2'), template: m.template }, 'mail written to local mailbox');
  }

  /** Dev / test helper: messages of the local mailbox, newest first. */
  async localMailbox(to?: string): Promise<(MailMessage & { at: string })[]> {
    const files = await readdir(this.dir).catch(() => [] as string[]);
    const out: (MailMessage & { at: string })[] = [];
    for (const f of files.sort().reverse()) {
      const m = JSON.parse(await readFile(resolve(this.dir, f), 'utf8')) as MailMessage & { at: string };
      if (!to || m.to === to) out.push(m);
    }
    return out;
  }
}
