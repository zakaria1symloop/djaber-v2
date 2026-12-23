// « Consignes générales » (docs/specs/15-back-office-v3.md §1.5, §5.6; Figma BO-09 `1135:45318`): the instructions every
// agent of every shop follows, written here by Djaber's administrators. Stored like the other platform settings —
// `PlatformSetting(key='ai_instructions', value={ text })` + one `PlatformSettingVersion` row per save (who, when, reason) —
// with the same optimistic check as `PlatformSettingsService.writeSetting` (a save made on an older version ⇒ 409 CONFLICT
// with who saved meanwhile). Every save and restore is audited (`setting.update`, entity `PlatformSetting`).
import { Injectable } from '@nestjs/common';
import { prisma, type Prisma, type Tx } from '@djaber/db';
import {
  BO_AI_INSTRUCTIONS_KEY,
  BO_AI_INSTRUCTIONS_MAX,
  BO_AI_INSTRUCTIONS_VERSIONS,
  type BoAiInstructionsDto,
  type BoAiInstructionsRestoreInput,
  type BoAiInstructionsSaveInput,
  type BoAiInstructionsVersionDto,
} from '@djaber/shared';
import { AuditService } from '../../../core/audit/audit.service';
import { conflict, notFound } from '../../../core/errors/app.exception';
import { auditAdmin, requireReason, sys, sysTx, toUserRef, userRefSelect, type PlatformActor } from '../../admin-ops/admin-ops.util';
import { isStaleRead, staleSave } from '../../admin-ops/settings/platform-settings.service';
import { instructionsTextOf, normalizeInstructions, resetPlatformInstructionsCache } from './platform-instructions';

type SettingRow = Prisma.PlatformSettingGetPayload<{ include: { updatedBy: typeof userRefSelect } }>;

@Injectable()
export class BoAiInstructionsService {
  constructor(private readonly audit: AuditService) {}

  private current(row: SettingRow | null) {
    return { text: instructionsTextOf(row?.value), version: row?.version ?? 0, updatedBy: toUserRef(row?.updatedBy), updatedAt: row?.updatedAt.toISOString() ?? null };
  }

  /** `GET admin/bo/ai/instructions` — the text in force, who saved it and when, and the last versions. */
  async get(): Promise<BoAiInstructionsDto> {
    return sys(async () => {
      const row = await prisma.platformSetting.findUnique({ where: { key: BO_AI_INSTRUCTIONS_KEY }, include: { updatedBy: userRefSelect } });
      const [versions, versionsTotal] = row
        ? await Promise.all([
            prisma.platformSettingVersion.findMany({ where: { settingId: row.id }, orderBy: { version: 'desc' }, take: BO_AI_INSTRUCTIONS_VERSIONS, include: { changedBy: userRefSelect } }),
            prisma.platformSettingVersion.count({ where: { settingId: row.id } }),
          ])
        : [[], 0];
      return {
        ...this.current(row),
        maxChars: BO_AI_INSTRUCTIONS_MAX,
        versions: versions.map((v): BoAiInstructionsVersionDto => {
          const text = instructionsTextOf(v.value);
          return { version: v.version, text, chars: text.length, changedBy: toUserRef(v.changedBy), reason: v.reason, at: v.at.toISOString(), current: v.version === row!.version };
        }),
        versionsTotal,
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
    const value: Prisma.InputJsonValue = { text };
    const data = { value, version, updatedById: actor.userId };
    if (current) {
      const done = await tx.platformSetting.updateMany({ where: { key: BO_AI_INSTRUCTIONS_KEY, version: current.version }, data });
      if (!done.count) throw stale(await tx.platformSetting.findUnique({ where: { key: BO_AI_INSTRUCTIONS_KEY }, include: { updatedBy: userRefSelect } }));
    }
    const row = current ? await tx.platformSetting.findUniqueOrThrow({ where: { key: BO_AI_INSTRUCTIONS_KEY } }) : await tx.platformSetting.create({ data: { key: BO_AI_INSTRUCTIONS_KEY, ...data } });
    await tx.platformSettingVersion.create({ data: { settingId: row.id, version, value, changedById: actor.userId, reason } });
    return { before: current ? { text: instructionsTextOf(current.value), version: current.version } : null, after: { text, version } };
  }

  private async saved(change: { before: unknown; after: unknown }, actor: PlatformActor, reason: string): Promise<BoAiInstructionsDto> {
    // this process answers with the new text at once; the worker reads it when its own cache of a few seconds expires
    resetPlatformInstructionsCache();
    await auditAdmin(this.audit, actor, { action: 'setting.update', entity: 'PlatformSetting', entityId: BO_AI_INSTRUCTIONS_KEY, before: change.before, after: change.after, reason });
    return this.get();
  }

  /** `PUT admin/bo/ai/instructions` — an empty text is allowed: the agents then follow the code and their shop only. */
  async save(input: BoAiInstructionsSaveInput, actor: PlatformActor): Promise<BoAiInstructionsDto> {
    const reason = requireReason(input.reason);
    const text = normalizeInstructions(input.text);
    return this.saved(await sysTx((tx) => this.write(tx, text, actor, reason, input.version)), actor, reason);
  }

  /** `POST admin/bo/ai/instructions/restore` — the text of an older version becomes the newest version (nothing is erased). */
  async restore(input: BoAiInstructionsRestoreInput, actor: PlatformActor): Promise<BoAiInstructionsDto> {
    const reason = requireReason(input.reason);
    const change = await sysTx(async (tx) => {
      const setting = await tx.platformSetting.findUnique({ where: { key: BO_AI_INSTRUCTIONS_KEY }, select: { id: true } });
      const old = setting ? await tx.platformSettingVersion.findUnique({ where: { settingId_version: { settingId: setting.id, version: input.version } } }) : null;
      if (!old) throw notFound();
      return this.write(tx, normalizeInstructions(instructionsTextOf(old.value)), actor, reason, input.readVersion);
    });
    return this.saved({ before: change.before, after: { ...change.after, restoredFrom: input.version } }, actor, reason);
  }
}
