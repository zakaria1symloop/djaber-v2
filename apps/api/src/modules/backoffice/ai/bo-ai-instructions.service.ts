// « Consignes générales » (docs/specs/15-back-office-v3.md §1.5, §5.6; Figma BO-09 `1135:45318`): the instructions every
// agent of every shop follows, edited here by Djaber's administrators. The editor opens on the ORIGINAL TEXT (the
// conversation rules written in the code) — owner request of 24/12/2026. Stored like the other platform settings —
// `PlatformSetting(key='ai_instructions', value={ text, mode: 'full' })` + one `PlatformSettingVersion` row per save (who,
// when, reason) — with the same optimistic check as `PlatformSettingsService.writeSetting` (a save made on an older version
// ⇒ 409 CONFLICT with who saved meanwhile). Every save and restore is audited (`setting.update`, entity `PlatformSetting`).
// The saved MODELS (a text kept under a name, loaded into the editor on demand) live in a second row,
// `PlatformSetting(key='ai_instructions_templates', value={ items })`: they change nothing for the agents.
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { prisma, type Prisma, type Tx } from '@djaber/db';
import {
  BO_AI_INSTRUCTIONS_KEY,
  BO_AI_INSTRUCTIONS_MAX,
  BO_AI_INSTRUCTIONS_TEMPLATES_KEY,
  BO_AI_INSTRUCTIONS_TEMPLATES_MAX,
  BO_AI_INSTRUCTIONS_VERSIONS,
  type BoAiInstructionsDto,
  type BoAiInstructionsRestoreInput,
  type BoAiInstructionsSaveInput,
  type BoAiInstructionsTemplateDto,
  type BoAiInstructionsTemplateSaveInput,
  type BoAiInstructionsVersionDto,
  type InboxUserRef,
} from '@djaber/shared';
import { AuditService } from '../../../core/audit/audit.service';
import { conflict, notFound, validationError } from '../../../core/errors/app.exception';
import { DEFAULT_GENERAL_RULES } from '../../ai/prompt/sections/identity';
import { auditAdmin, requireReason, sys, sysTx, toUserRef, userRefSelect, type PlatformActor } from '../../admin-ops/admin-ops.util';
import { isStaleRead, staleSave } from '../../admin-ops/settings/platform-settings.service';
import { editorTextOf, normalizeInstructions, resetPlatformInstructionsCache } from './platform-instructions';

type SettingRow = Prisma.PlatformSettingGetPayload<{ include: { updatedBy: typeof userRefSelect } }>;
/** A model as it is stored: the administrator who saved it is kept by value (a model outlives nobody's account). */
type StoredTemplate = { id: string; name: string; text: string; savedBy: InboxUserRef | null; at: string };

/** The stored value of the models row ⇒ its items (anything malformed is dropped). */
const templatesOf = (value: unknown): StoredTemplate[] => {
  const items = value && typeof value === 'object' ? (value as { items?: unknown }).items : null;
  return Array.isArray(items) ? (items as StoredTemplate[]).filter((t) => t && typeof t.id === 'string' && typeof t.name === 'string' && typeof t.text === 'string') : [];
};
const templateDto = (t: StoredTemplate): BoAiInstructionsTemplateDto => ({ id: t.id, name: t.name, text: t.text, chars: t.text.length, savedBy: t.savedBy ?? null, at: t.at });

@Injectable()
export class BoAiInstructionsService {
  constructor(private readonly audit: AuditService) {}

  private current(row: SettingRow | null) {
    const text = editorTextOf(row?.value, !!row);
    return { text, version: row?.version ?? 0, updatedBy: toUserRef(row?.updatedBy), updatedAt: row?.updatedAt.toISOString() ?? null, isDefault: text === DEFAULT_GENERAL_RULES };
  }

  /** `GET admin/bo/ai/instructions` — the text in force (the original text while nothing was saved), who saved it and when, the last versions, the models. */
  async get(): Promise<BoAiInstructionsDto> {
    return sys(async () => {
      const [row, models] = await Promise.all([
        prisma.platformSetting.findUnique({ where: { key: BO_AI_INSTRUCTIONS_KEY }, include: { updatedBy: userRefSelect } }),
        prisma.platformSetting.findUnique({ where: { key: BO_AI_INSTRUCTIONS_TEMPLATES_KEY }, select: { value: true } }),
      ]);
      const [versions, versionsTotal] = row
        ? await Promise.all([
            prisma.platformSettingVersion.findMany({ where: { settingId: row.id }, orderBy: { version: 'desc' }, take: BO_AI_INSTRUCTIONS_VERSIONS, include: { changedBy: userRefSelect } }),
            prisma.platformSettingVersion.count({ where: { settingId: row.id } }),
          ])
        : [[], 0];
      return {
        ...this.current(row),
        maxChars: BO_AI_INSTRUCTIONS_MAX,
        defaultText: DEFAULT_GENERAL_RULES,
        versions: versions.map((v): BoAiInstructionsVersionDto => {
          const text = editorTextOf(v.value);
          return { version: v.version, text, chars: text.length, changedBy: toUserRef(v.changedBy), reason: v.reason, at: v.at.toISOString(), current: v.version === row!.version };
        }),
        versionsTotal,
        templates: templatesOf(models?.value).map(templateDto),
      };
    });
  }

  /**
   * Writes the text as a new version (inside the caller's transaction). `read` = the version the screen read: anything
   * but the stored one ⇒ `409 CONFLICT` (details: who saved meanwhile, when, and the text now stored); the update is
   * conditional on the version just read, so two saves of the same instant cannot both pass.
   */
  private async write(tx: Tx, text: string, actor: PlatformActor, reason: string, read: number | undefined) {
    const current = await tx.platformSetting.findUnique({ where: { key: BO_AI_INSTRUCTIONS_KEY }, include: { updatedBy: userRefSelect } });
    const stale = (row: SettingRow | null) => conflict(staleSave(row ? { by: toUserRef(row.updatedBy), at: row.updatedAt } : null, this.current(row)));
    if (isStaleRead(read, current?.version ?? 0)) throw stale(current);
    const version = (current?.version ?? 0) + 1;
    // `mode: 'full'`: the text takes the place of the conversation rules of the code (a value without it is an older extra block)
    const value: Prisma.InputJsonValue = { text, mode: 'full' };
    const data = { value, version, updatedById: actor.userId };
    if (current) {
      const done = await tx.platformSetting.updateMany({ where: { key: BO_AI_INSTRUCTIONS_KEY, version: current.version }, data });
      if (!done.count) throw stale(await tx.platformSetting.findUnique({ where: { key: BO_AI_INSTRUCTIONS_KEY }, include: { updatedBy: userRefSelect } }));
    }
    const row = current ? await tx.platformSetting.findUniqueOrThrow({ where: { key: BO_AI_INSTRUCTIONS_KEY } }) : await tx.platformSetting.create({ data: { key: BO_AI_INSTRUCTIONS_KEY, ...data } });
    await tx.platformSettingVersion.create({ data: { settingId: row.id, version, value, changedById: actor.userId, reason } });
    return { before: current ? { text: editorTextOf(current.value), version: current.version } : null, after: { text, version } };
  }

  private async saved(change: { before: unknown; after: unknown }, actor: PlatformActor, reason: string): Promise<BoAiInstructionsDto> {
    // this process answers with the new text at once; the worker reads it when its own cache of a few seconds expires
    resetPlatformInstructionsCache();
    await auditAdmin(this.audit, actor, { action: 'setting.update', entity: 'PlatformSetting', entityId: BO_AI_INSTRUCTIONS_KEY, before: change.before, after: change.after, reason });
    return this.get();
  }

  /**
   * `PUT admin/bo/ai/instructions` — the text takes the place of the conversation rules of every agent. An empty text
   * (no conversation rule at all) passes only with `allowEmpty` — the danger zone of the screen; the schema refuses it otherwise.
   */
  async save(input: BoAiInstructionsSaveInput, actor: PlatformActor): Promise<BoAiInstructionsDto> {
    const reason = requireReason(input.reason);
    const text = normalizeInstructions(input.text);
    if (!text && !input.allowEmpty) throw validationError({ text: 'validation.required' });
    return this.saved(await sysTx((tx) => this.write(tx, text, actor, reason, input.version)), actor, reason);
  }

  /** `POST admin/bo/ai/instructions/restore` — the text of an older version becomes the newest version (nothing is erased). */
  async restore(input: BoAiInstructionsRestoreInput, actor: PlatformActor): Promise<BoAiInstructionsDto> {
    const reason = requireReason(input.reason);
    const change = await sysTx(async (tx) => {
      const setting = await tx.platformSetting.findUnique({ where: { key: BO_AI_INSTRUCTIONS_KEY }, select: { id: true } });
      const old = setting ? await tx.platformSettingVersion.findUnique({ where: { settingId_version: { settingId: setting.id, version: input.version } } }) : null;
      if (!old) throw notFound();
      return this.write(tx, normalizeInstructions(editorTextOf(old.value)), actor, reason, input.readVersion);
    });
    return this.saved({ before: change.before, after: { ...change.after, restoredFrom: input.version } }, actor, reason);
  }

  /** Writes the models row (created on the first model). The models change nothing for the agents: no reason, but audited. */
  private async writeTemplates(change: (items: StoredTemplate[], by: InboxUserRef | null) => StoredTemplate[], actor: PlatformActor): Promise<BoAiInstructionsDto> {
    const done = await sysTx(async (tx) => {
      const [row, user] = await Promise.all([
        tx.platformSetting.findUnique({ where: { key: BO_AI_INSTRUCTIONS_TEMPLATES_KEY } }),
        tx.user.findUnique({ where: { id: actor.userId }, ...userRefSelect }),
      ]);
      const before = templatesOf(row?.value);
      const after = change(before, toUserRef(user));
      const value = { items: after } as unknown as Prisma.InputJsonValue;
      if (row) await tx.platformSetting.update({ where: { key: BO_AI_INSTRUCTIONS_TEMPLATES_KEY }, data: { value, version: row.version + 1, updatedById: actor.userId } });
      else await tx.platformSetting.create({ data: { key: BO_AI_INSTRUCTIONS_TEMPLATES_KEY, value, version: 1, updatedById: actor.userId } });
      return { before: before.map((t) => t.name), after: after.map((t) => t.name) };
    });
    await auditAdmin(this.audit, actor, { action: 'setting.update', entity: 'PlatformSetting', entityId: BO_AI_INSTRUCTIONS_TEMPLATES_KEY, before: { models: done.before }, after: { models: done.after } });
    return this.get();
  }

  /**
   * `POST admin/bo/ai/instructions/templates` — keeps a text as a model. A model of the same name (case ignored) is
   * replaced; a new name once `BO_AI_INSTRUCTIONS_TEMPLATES_MAX` models exist ⇒ `422 fields.name`.
   */
  saveTemplate(input: BoAiInstructionsTemplateSaveInput, actor: PlatformActor): Promise<BoAiInstructionsDto> {
    const name = input.name.trim().replace(/\s+/g, ' ');
    const text = normalizeInstructions(input.text);
    if (!text) throw validationError({ text: 'validation.required' });
    return this.writeTemplates((items, by) => {
      const same = (t: StoredTemplate) => t.name.toLowerCase() === name.toLowerCase();
      if (!items.some(same) && items.length >= BO_AI_INSTRUCTIONS_TEMPLATES_MAX) throw validationError({ name: 'validation.range' });
      return [{ id: items.find(same)?.id ?? randomUUID(), name, text, savedBy: by, at: new Date().toISOString() }, ...items.filter((t) => !same(t))];
    }, actor);
  }

  /** `DELETE admin/bo/ai/instructions/templates/:id` — unknown model ⇒ 404. */
  deleteTemplate(id: string, actor: PlatformActor): Promise<BoAiInstructionsDto> {
    return this.writeTemplates((items) => {
      if (!items.some((t) => t.id === id)) throw notFound();
      return items.filter((t) => t.id !== id);
    }, actor);
  }
}
