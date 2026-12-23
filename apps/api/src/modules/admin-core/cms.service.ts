// ADM-08 CMS per locale (D26): entries by type, FR / AR / EN statuses, scheduling window (`sched-cms-publish`), publish with
// `CMS_LOCALE_MISSING` unless "replier sur FR", versions, signed preview link, AI translation from FR (worker job).
import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import type { ActionDescriptor, AdminCmsCounts, AdminCmsQuery, AdminCreateCmsInput, AdminPatchCmsInput, AdminPutCmsLocaleInput, CmsEntryAdminDto, CmsPreviewLinkDto, CmsVersionDto } from '@djaber/shared';
import { Prisma, prisma, TenantContext, type CmsEntry, type CmsEntryLocale, type Job, type Locale, type Tx } from '@djaber/db';
import { AuditService } from '../../core/audit/audit.service';
import { TokenService } from '../../core/auth/token.service';
import { ConfigService } from '../../core/config/config.service';
import { AppException, notFound } from '../../core/errors/app.exception';
import { page, toSkipTake, type Page } from '../../core/http/pagination';
import { ProcessorRegistry } from '../../core/queue/processor.registry';
import { canPlatform } from '../../core/rbac/permission-matrix';
import { AI_GATEWAY, AiProviderError, type AiGateway } from '../ai/provider/ai.gateway';
import { RoutingService } from '../ai/routing.service';
import { NotificationProducer } from '../notifications/notification.producer';
import { announcementTargetWhere } from '../public-site/announcements.service';
import { liveTexts, snapshotTexts } from '../public-site/cms-live';
import { AdminJobsService } from './admin-jobs.service';
import { STATE_REFUSED, assertUuid, iso, offered, requireReason, userRef, userSelect, type AdminActor } from './admin.util';
import { parseTranslation, translationMessage, translationSystem, type TranslationLocale, type TranslationSource } from './cms-translation';

/** Types with a public page (`/legal/:key`, `/help/:key`, `/preview/cms/:key` ⇒ page): only they get a signed preview link. */
const PREVIEWABLE: readonly string[] = ['legal', 'help', 'page'];

const LOCALES: Locale[] = ['fr', 'ar', 'en'];
const SLUG = /^[a-z0-9]+(?:[-_.][a-z0-9]+)*$/;
const TYPES = ['announcement', 'legal', 'help', 'email', 'plan_text', 'system_message_default', 'page'] as const;

/**
 * ADM-08 channels of an announcement (fix 22/12, CMS-006): the delivery channels of its notification the admin did NOT tick.
 * An entry saved with no channel at all (older entries, API callers) keeps every channel, as before.
 */
export const announcementMutedChannels = (channels: readonly string[]): ('email' | 'push')[] =>
  channels.length === 0 ? [] : (['email', 'push'] as const).filter((c) => !channels.includes(c));
type Full = CmsEntry & { locales: (CmsEntryLocale & { updatedBy: { id: string; firstName: string; lastName: string; email: string; avatarUrl: string | null } | null })[]; versions: { version: number; snapshot: unknown; at: Date; createdBy: { id: string; firstName: string; lastName: string; email: string; avatarUrl: string | null } | null }[]; createdBy: { id: string; firstName: string; lastName: string; email: string; avatarUrl: string | null } | null };

@Injectable()
export class CmsAdminService implements OnModuleInit {
  constructor(
    private readonly audit: AuditService,
    private readonly tokens: TokenService,
    private readonly config: ConfigService,
    private readonly registry: ProcessorRegistry,
    private readonly jobs: AdminJobsService,
    private readonly notifications: NotificationProducer,
    private readonly routing: RoutingService,
    @Inject(AI_GATEWAY) private readonly gateway: AiGateway,
  ) {}

  onModuleInit() {
    this.registry.cron('sched-cms-publish', '*/5 * * * *', () => this.publishDue());
    this.jobs.handle('cms-translate', (job) => this.runTranslate(job));
  }

  private async log(actor: AdminActor, action: string, id: string, before: unknown, after: unknown, reason: string | null = null) {
    await this.audit.write({ actorType: 'admin', actorId: actor.userId, actorRole: actor.platformRole, action, entity: 'CmsEntry', entityId: id, before, after, reason, ip: actor.ip, userAgent: actor.userAgent });
  }
  private readonly include = { locales: { include: { updatedBy: { select: userSelect } } }, versions: { include: { createdBy: { select: userSelect } }, orderBy: { version: 'desc' as const } }, createdBy: { select: userSelect } };

  private filled(l: CmsEntryLocale | undefined) {
    return !!l && !!l.title.trim() && !!l.body.trim();
  }

  private dto(e: Full, actor: AdminActor): CmsEntryAdminDto {
    const can = canPlatform(actor.platformRole, 'admin.cms.write');
    const a = (key: string, ok = true): ActionDescriptor => (can && ok ? { key, enabled: true } : { key, enabled: false, reasonCode: can ? STATE_REFUSED : 'FORBIDDEN' });
    const missing = LOCALES.filter((l) => !this.filled(e.locales.find((x) => x.locale === l)));
    // ADMIN-05: the French text is the source of every other language — without it, publish / translate stay greyed with
    // that reason; an entry already published is simply not offered « Publier » / « Programmer » (UX-060)
    const needsFr = (d: ActionDescriptor): ActionDescriptor => (can && !d.enabled && missing.includes('fr') ? { key: d.key, enabled: false, reasonCode: 'CMS_LOCALE_MISSING', reasonParams: { locales: 'FR' } } : d);
    // a published entry holding unpublished changes (a locale saved as a draft, or emptied) can be published again
    const live = e.status === 'published' ? liveTexts(e) : [];
    const changed = e.locales.some((l) => l.status !== 'published' && (this.filled(l) || live.some((x) => x.locale === l.locale)));
    const last = [...e.locales].sort((x, y) => y.updatedAt.getTime() - x.updatedAt.getTime())[0];
    return {
      id: e.id,
      key: e.key,
      type: e.type,
      category: e.category,
      target: (e.target ?? {}) as Record<string, unknown>,
      channels: e.channels,
      startsAt: iso(e.startsAt),
      endsAt: iso(e.endsAt),
      link: e.link,
      sortOrder: e.sortOrder,
      status: e.status,
      currentVersion: e.currentVersion,
      locales: LOCALES.map((loc) => {
        const l = e.locales.find((x) => x.locale === loc);
        return { locale: loc, title: l?.title ?? '', body: l?.body ?? '', status: this.filled(l) ? l!.status : 'missing', fallbackToFr: l?.fallbackToFr ?? false, updatedBy: userRef(l?.updatedBy ?? null), updatedAt: iso(l?.updatedAt ?? null) };
      }),
      versions: e.versions.map((v) => ({ version: v.version, publishedAt: v.at.toISOString(), publishedBy: userRef(v.createdBy) })),
      createdBy: userRef(e.createdBy),
      createdAt: e.createdAt.toISOString(),
      updatedAt: e.updatedAt.toISOString(),
      updatedBy: userRef(last?.updatedBy ?? null) ?? userRef(e.createdBy),
      actions: offered([
        { ...a('edit', e.status !== 'archived'), primary: true },
        e.status === 'published' && !changed ? a('publish', false) : needsFr(a('publish', !missing.includes('fr'))),
        a('schedule', e.status !== 'published'),
        a('unpublish', e.status === 'published' || e.status === 'scheduled'),
        needsFr(a('translate', !missing.includes('fr'))),
        // tester report 22/10 UX-025: the signed 24 h link is for the entries with a public page only (03 PUB-03); an
        // announcement is previewed in the admin as the clients see it — banner, notification, public site (tester log
        // 26/10 UX-035); e-mails / plan texts / system messages have no preview
        ...(PREVIEWABLE.includes(e.type) || e.type === 'announcement' ? [{ key: 'preview', enabled: true }] : []),
        ...(e.currentVersion > 0 ? [{ key: 'versions', enabled: true }] : []),
      ]),
    };
  }

  async list(q: AdminCmsQuery, actor: AdminActor): Promise<Page<CmsEntryAdminDto> & { meta: { counts: AdminCmsCounts } }> {
    const and: Prisma.CmsEntryWhereInput[] = [];
    if (q.type?.length) and.push({ type: { in: q.type as never } });
    if (q.status?.length) and.push({ status: { in: q.status as never } });
    if (q.missingLocale) and.push({ NOT: { locales: { some: { locale: q.missingLocale, title: { not: '' }, body: { not: '' } } } } });
    if (q.target) and.push({ target: { path: ['scope'], equals: q.target } });
    if (q.updatedById) and.push({ locales: { some: { updatedById: q.updatedById } } });
    if (q.q) and.push({ OR: [{ key: { contains: q.q, mode: 'insensitive' } }, { locales: { some: { OR: [{ title: { contains: q.q, mode: 'insensitive' } }, { body: { contains: q.q, mode: 'insensitive' } }] } } }] });
    const where: Prisma.CmsEntryWhereInput = and.length ? { AND: and } : {};
    const [total, rows, counts] = await Promise.all([
      prisma.cmsEntry.count({ where }),
      prisma.cmsEntry.findMany({ where, include: this.include, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], ...toSkipTake(q) }),
      prisma.cmsEntry.groupBy({ by: ['type'], _count: { _all: true } }),
    ]);
    return { ...page(rows.map((e) => this.dto(e as Full, actor)), total, q), meta: { counts: Object.fromEntries(TYPES.map((t) => [t, counts.find((c) => c.type === t)?._count._all ?? 0])) as AdminCmsCounts } };
  }

  /**
   * Back office V3 (spec 15 §5.10, « Contenus »): the entries of `ids`, in that order, presented as the list presents them
   * (`GET /admin/bo/settings/contents` filters and sorts, then asks for its page here). An id that no longer exists is left out.
   */
  async byIds(ids: readonly string[], actor: AdminActor): Promise<CmsEntryAdminDto[]> {
    if (!ids.length) return [];
    const rows = await prisma.cmsEntry.findMany({ where: { id: { in: [...ids] } }, include: this.include });
    const by = new Map(rows.map((r) => [r.id, r]));
    return ids.flatMap((id) => (by.has(id) ? [this.dto(by.get(id) as Full, actor)] : []));
  }

  private async full(id: string): Promise<Full> {
    assertUuid(id);
    const e = await prisma.cmsEntry.findUnique({ where: { id }, include: this.include });
    if (!e) throw notFound();
    return e as Full;
  }

  async get(id: string, actor: AdminActor) {
    return this.dto(await this.full(id), actor);
  }

  private window(startsAt?: string | null, endsAt?: string | null) {
    const s = startsAt ? new Date(startsAt) : null;
    const e = endsAt ? new Date(endsAt) : null;
    if (s && e && e <= s) throw new AppException('VALIDATION_ERROR', {}, { endsAt: 'validation.end_before_start' });
    return { s, e };
  }

  async create(input: AdminCreateCmsInput, actor: AdminActor) {
    const key = input.key.trim().toLowerCase();
    if (!SLUG.test(key) || key.length > 80) throw new AppException('CMS_SLUG_INVALID', {}, { key: 'validation.slug' });
    if (await prisma.cmsEntry.findUnique({ where: { key } })) throw new AppException('CMS_SLUG_TAKEN', {}, { key: 'validation.taken' });
    const { s, e } = this.window(input.startsAt, input.endsAt);
    const row = await prisma.$transaction(async (db) => {
      const entry = await db.cmsEntry.create({ data: { key, type: input.type, category: input.category ?? null, target: (input.target ?? {}) as Prisma.InputJsonValue, channels: input.channels ?? [], startsAt: s, endsAt: e, link: input.link ?? null, sortOrder: input.sortOrder ?? 0, createdById: actor.userId } });
      for (const loc of LOCALES) {
        const l = input.locales?.[loc as 'fr' | 'ar' | 'en'];
        await db.cmsEntryLocale.create({ data: { entryId: entry.id, locale: loc, title: l?.title ?? '', body: l?.body ?? '', status: l && l.title && l.body ? 'draft' : 'missing', fallbackToFr: l?.fallbackToFr ?? false, updatedById: actor.userId } });
      }
      return entry;
    });
    await this.log(actor, 'cms.create', row.id, null, { key, type: input.type });
    return this.get(row.id, actor);
  }

  async patch(id: string, input: AdminPatchCmsInput, actor: AdminActor) {
    const e = await this.full(id);
    const { s, e: end } = this.window(input.startsAt === undefined ? iso(e.startsAt) : input.startsAt, input.endsAt === undefined ? iso(e.endsAt) : input.endsAt);
    await prisma.cmsEntry.update({
      where: { id },
      data: {
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.target !== undefined ? { target: input.target as Prisma.InputJsonValue } : {}),
        ...(input.channels !== undefined ? { channels: input.channels } : {}),
        ...(input.startsAt !== undefined ? { startsAt: s } : {}),
        ...(input.endsAt !== undefined ? { endsAt: end } : {}),
        ...(input.link !== undefined ? { link: input.link } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      },
    });
    await this.log(actor, 'cms.update', id, Object.fromEntries(Object.keys(input).map((k) => [k, (e as Record<string, unknown>)[k]])), input);
    return this.get(id, actor);
  }

  async putLocale(id: string, locale: string, input: AdminPutCmsLocaleInput, actor: AdminActor) {
    if (!LOCALES.includes(locale as Locale)) throw notFound();
    const e = await this.full(id);
    const status = this.draftStatus(e, locale as Locale, input);
    await prisma.$transaction(async (db) => {
      await this.keepLive(db as Tx, e);
      await db.cmsEntryLocale.upsert({
        where: { entryId_locale: { entryId: id, locale: locale as Locale } },
        create: { entryId: id, locale: locale as Locale, title: input.title, body: input.body, status, fallbackToFr: input.fallbackToFr ?? false, updatedById: actor.userId },
        update: { title: input.title, body: input.body, status, ...(input.fallbackToFr !== undefined ? { fallbackToFr: input.fallbackToFr } : {}), updatedById: actor.userId },
      });
      await db.cmsEntry.update({ where: { id }, data: { updatedAt: new Date() } });
    });
    await this.log(actor, 'cms.locale_update', id, { locale, title: e.locales.find((l) => l.locale === locale)?.title ?? null }, { locale, title: input.title, bodyChars: input.body.length });
    return this.get(id, actor);
  }

  /** A text saved on an entry is a draft — except the live text saved again on a published entry (nothing to publish). */
  private draftStatus(e: CmsEntry & { locales: CmsEntryLocale[]; versions: { version: number; snapshot: unknown }[] }, locale: Locale, t: { title: string; body: string }) {
    if (!t.title.trim() || !t.body.trim()) return 'missing' as const;
    const live = e.status === 'published' ? liveTexts(e).find((x) => x.locale === locale) : undefined;
    return live && live.title === t.title && live.body === t.body ? ('published' as const) : ('draft' as const);
  }

  /**
   * Before a text of a published entry changes: the snapshot of the current version holds exactly what is online (rows seeded
   * or refreshed without a version are copied into it) — readers get it until the next publication (`liveTexts`).
   */
  private async keepLive(tx: Tx, e: CmsEntry & { locales: CmsEntryLocale[]; versions: { version: number; snapshot: unknown }[] }) {
    if (e.status !== 'published') return;
    const live = liveTexts(e);
    const current = e.versions.find((v) => v.version === e.currentVersion);
    const kept = snapshotTexts(current?.snapshot);
    if (current && live.every((l) => kept.some((k) => k.locale === l.locale && k.title === l.title && k.body === l.body))) return;
    const locales = LOCALES.map((l) => live.find((x) => x.locale === l) ?? { locale: l, title: '', body: '' });
    const snapshot = { type: e.type, target: e.target, channels: e.channels, startsAt: iso(e.startsAt), endsAt: iso(e.endsAt), link: e.link, ...((current?.snapshot ?? {}) as object), locales: locales.map((l) => ({ ...l, fallbackToFr: !l.title })) } as Prisma.InputJsonValue;
    await tx.cmsEntryVersion.upsert({ where: { entryId_version: { entryId: e.id, version: e.currentVersion } }, create: { entryId: e.id, version: e.currentVersion, createdById: e.createdById, snapshot }, update: { snapshot } });
  }

  /** Locale rule: FR always required; AR / EN required unless "replier sur FR" (`CMS_LOCALE_MISSING {locales}`). */
  private checkLocales(e: Full, fallbackToFr: boolean | undefined) {
    const missing = LOCALES.filter((l) => !this.filled(e.locales.find((x) => x.locale === l)));
    if (missing.includes('fr')) throw new AppException('CMS_LOCALE_MISSING', { locales: missing.join(', ') });
    const unresolved = missing.filter((l) => !fallbackToFr && !e.locales.find((x) => x.locale === l)?.fallbackToFr);
    if (unresolved.length) throw new AppException('CMS_LOCALE_MISSING', { locales: unresolved.join(', ') });
    return missing;
  }

  private async doPublish(tx: Tx, e: Full, missing: Locale[], byId: string) {
    const version = e.currentVersion + 1;
    for (const l of LOCALES) {
      if (missing.includes(l)) await tx.cmsEntryLocale.updateMany({ where: { entryId: e.id, locale: l }, data: { fallbackToFr: true, status: 'missing' } });
      else await tx.cmsEntryLocale.updateMany({ where: { entryId: e.id, locale: l }, data: { status: 'published' } });
    }
    await tx.cmsEntry.update({ where: { id: e.id }, data: { status: 'published', currentVersion: version, ...(e.startsAt && e.startsAt > new Date() ? {} : {}) } });
    await tx.cmsEntryVersion.create({ data: { entryId: e.id, version, createdById: byId, snapshot: { type: e.type, target: e.target, channels: e.channels, startsAt: iso(e.startsAt), endsAt: iso(e.endsAt), link: e.link, locales: e.locales.map((l) => ({ locale: l.locale, title: l.title, body: l.body, fallbackToFr: missing.includes(l.locale) || l.fallbackToFr })) } as Prisma.InputJsonValue } });
    // 03-events §5.1 `platform.announcement`: in-app to the targeted workspaces (target.scope paid / free / trial and / or
    // target.planSlugs / target.workspaceIds; none = all) — the same rule as the merchant banner (`GET /announcements`).
    // The title travels in the three languages (a language left to « replier sur FR » carries the French one)
    if (e.type === 'announcement' && (e.channels.length === 0 || e.channels.some((c) => c === 'in_app' || c === 'banner' || c === 'email' || c === 'push'))) {
      const wss = await tx.workspace.findMany({
        where: { deletedAt: null, status: 'active', ...announcementTargetWhere(e.target) },
        select: { id: true },
        take: 10_000,
      });
      const titleOf = (loc: Locale) => e.locales.find((l) => l.locale === loc && this.filled(l))?.title ?? e.locales.find((l) => l.locale === 'fr')?.title ?? '';
      const titles = { title: titleOf('fr'), title_fr: titleOf('fr'), title_ar: titleOf('ar'), title_en: titleOf('en') };
      // fix 22/12 (CMS-006): the boxes « E-mail » / « Push mobile » are a ceiling — not ticked ⇒ never sent; ticked ⇒ the
      // owner's own preference still decides (03 §15 `platform.announcement`)
      const mute = announcementMutedChannels(e.channels);
      for (const w of wss) {
        await TenantContext.runAs(w.id, () => this.notifications.emit(tx, { type: 'platform_announcement', workspaceId: w.id, target: { owner: true }, key: `platform_announcement:${e.id}:${version}:${w.id}`, data: { cmsEntryId: e.id, ...titles }, ...(mute.length ? { mute } : {}) }));
      }
    }
    return version;
  }

  /** journey J13r (J13-4): a publication reaches every merchant / visitor — it carries a reason (≥ 10 chars) like an unpublish. */
  async publish(id: string, fallbackToFr: boolean | undefined, reasonIn: string | undefined, actor: AdminActor) {
    const e = await this.full(id);
    const missing = this.checkLocales(e, fallbackToFr);
    const reason = requireReason(reasonIn);
    const version = await prisma.$transaction((db) => this.doPublish(db as Tx, e, missing, actor.userId), { timeout: 60_000 });
    await this.log(actor, 'cms.publish', id, { status: e.status, version: e.currentVersion }, { status: 'published', version, fallbackLocales: missing }, reason);
    return this.get(id, actor);
  }

  async schedule(id: string, input: { startsAt: string; endsAt?: string | null; fallbackToFr?: boolean }, actor: AdminActor) {
    const e = await this.full(id);
    this.checkLocales(e, input.fallbackToFr);
    const { s, e: end } = this.window(input.startsAt, input.endsAt === undefined ? iso(e.endsAt) : input.endsAt);
    if (!s || s <= new Date()) throw new AppException('VALIDATION_ERROR', {}, { startsAt: 'validation.range' });
    await prisma.$transaction(async (db) => {
      await db.cmsEntry.update({ where: { id }, data: { status: 'scheduled', startsAt: s, endsAt: end } });
      if (input.fallbackToFr) await db.cmsEntryLocale.updateMany({ where: { entryId: id, OR: [{ title: '' }, { body: '' }] }, data: { fallbackToFr: true } });
    });
    await this.log(actor, 'cms.schedule', id, { status: e.status, startsAt: iso(e.startsAt) }, { status: 'scheduled', startsAt: s.toISOString(), endsAt: iso(end) });
    return this.get(id, actor);
  }

  /** journeys 16/11 J13-4: the reason (≥ 10 chars) is asked by the dialog and logged — the endpoint dropped the body it was sent. */
  async unpublish(id: string, reasonIn: string | undefined, actor: AdminActor) {
    const reason = requireReason(reasonIn);
    const e = await this.full(id);
    if (e.status !== 'published' && e.status !== 'scheduled') throw new AppException('CONFLICT', {}, {}, { status: e.status });
    await prisma.$transaction(async (db) => {
      await db.cmsEntry.update({ where: { id }, data: { status: 'draft' } });
      await db.cmsEntryLocale.updateMany({ where: { entryId: id, status: 'published' }, data: { status: 'draft' } });
    });
    await this.log(actor, 'cms.unpublish', id, { status: e.status }, { status: 'draft' }, reason);
    return this.get(id, actor);
  }

  /** `sched-cms-publish` (every 5 min): scheduled entries whose `startsAt` is reached are published (version +1). */
  async publishDue(now = new Date()): Promise<number> {
    return TenantContext.runSystem(async () => {
      const due = await prisma.cmsEntry.findMany({ where: { status: 'scheduled', startsAt: { lte: now } }, include: this.include });
      let n = 0;
      for (const e of due) {
        const missing = LOCALES.filter((l) => !this.filled(e.locales.find((x) => x.locale === l)));
        if (missing.includes('fr')) continue;
        await prisma.$transaction((db) => this.doPublish(db as Tx, e as Full, missing, e.createdById), { timeout: 60_000 });
        await this.audit.write({ actorType: 'system', action: 'cms.publish', entity: 'CmsEntry', entityId: e.id, after: { scheduled: true } });
        n++;
      }
      return n;
    });
  }

  async versions(id: string): Promise<CmsVersionDto[]> {
    await this.full(id);
    const rows = await prisma.cmsEntryVersion.findMany({ where: { entryId: id }, include: { createdBy: { select: userSelect } }, orderBy: { version: 'desc' } });
    return rows.map((v) => ({ version: v.version, snapshot: v.snapshot as Record<string, unknown>, createdBy: userRef(v.createdBy), at: v.at.toISOString() }));
  }

  /** Signed preview URL, 24 h (the public CMS pages accept `?preview=<token>`). */
  async previewLink(id: string): Promise<CmsPreviewLinkDto> {
    const e = await this.full(id);
    if (!PREVIEWABLE.includes(e.type)) throw notFound();
    const ttl = 24 * 3600;
    const token = await this.tokens.signPurpose('cms_preview', { entryId: e.id, key: e.key }, ttl);
    const base = this.config.get('PUBLIC_WEB_URL').replace(/\/$/, '');
    const path = e.type === 'legal' ? `/legal/${e.key}` : e.type === 'help' ? `/help/${e.key}` : `/preview/cms/${e.key}`;
    return { url: `${base}${path}?preview=${encodeURIComponent(token)}`, expiresAt: new Date(Date.now() + ttl * 1000).toISOString() };
  }

  /** `POST /admin/cms/:id/translate { to }` → 202 `{ jobId }` (AI never called from the HTTP handler). */
  async translate(id: string, to: ('ar' | 'en')[], actor: AdminActor) {
    const e = await this.full(id);
    if (!this.filled(e.locales.find((l) => l.locale === 'fr'))) throw new AppException('CMS_LOCALE_MISSING', { locales: 'fr' });
    const job = await this.jobs.create('translate', 'cms-translate', { entryId: id, to }, actor.userId);
    await this.log(actor, 'cms.translate', id, null, { to, jobId: job.id });
    return { jobId: job.id };
  }

  private async runTranslate(job: Job) {
    const p = job.payload as { entryId: string; to: ('ar' | 'en')[] };
    const e = await prisma.cmsEntry.findUnique({ where: { id: p.entryId }, include: { locales: true, versions: true } });
    if (!e) throw new AppException('NOT_FOUND');
    const fr = e.locales.find((l) => l.locale === 'fr');
    if (!fr || !this.filled(fr)) throw new AppException('CMS_LOCALE_MISSING', { locales: 'fr' });
    // QA 21/12 (point 32a): every language is translated and validated (cms-translation.ts) BEFORE anything is written —
    // an answer that does not validate fails the job and the entry keeps its texts (free text was stored as it came:
    // the model's reasoning became an announcement's English title on 26/10)
    const texts: { loc: TranslationLocale; title: string; body: string }[] = [];
    for (const loc of p.to) {
      const answer = await this.translationAnswer(loc, fr);
      const parsed = parseTranslation(answer.text, loc, fr, { finishReason: answer.finishReason, checkLanguage: answer.live });
      if (!parsed.ok) throw new AppException('VALIDATION_ERROR', {}, {}, { reason: 'translation_invalid', locale: loc, why: parsed.why });
      texts.push({ loc, ...parsed.value });
    }
    await prisma.$transaction(async (db) => {
      await this.keepLive(db as Tx, e);
      for (const { loc, title, body } of texts) {
        const status = this.draftStatus(e, loc, { title, body });
        await db.cmsEntryLocale.upsert({ where: { entryId_locale: { entryId: e.id, locale: loc } }, create: { entryId: e.id, locale: loc, title, body, status, updatedById: job.createdById! }, update: { title, body, status, updatedById: job.createdById! } });
      }
    });
    return { result: { entryId: e.id, locales: texts.map((t) => t.loc) } };
  }

  /**
   * The model's raw answer for one language: one structured call for the title and the body together. Fake adapter (dev,
   * tests): the same JSON object, the French text marked « [AR] … ». A provider failure fails the job with its own
   * reason (`AI_PROVIDER_ERROR`, `details.reason = translation_provider`) instead of « Erreur interne ».
   */
  private async translationAnswer(loc: TranslationLocale, fr: TranslationSource): Promise<{ text: string; finishReason?: string; live: boolean }> {
    const mark = (text: string, max: number) => `[${loc.toUpperCase()}] ${text}`.slice(0, max);
    if (this.gateway.driver !== 'live') return { text: JSON.stringify({ locale: loc, title: mark(fr.title, 300), body: mark(fr.body, 100_000) }), live: false };
    try {
      const r = await this.routing.call('text', (model, timeoutMs) => this.gateway.generate({ model: model.ref, purpose: 'reply', system: translationSystem(loc), messages: [{ role: 'user', content: translationMessage(fr) }], maxTokens: 4000, timeoutMs }));
      return { text: r.value.text, finishReason: r.value.finishReason, live: true };
    } catch (err) {
      if (err instanceof AiProviderError) throw new AppException('AI_PROVIDER_ERROR', {}, {}, { reason: 'translation_provider', locale: loc });
      throw err;
    }
  }
}
