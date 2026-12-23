import { Module } from '@nestjs/common';
import { BoJournalController } from './bo-journal.controller';
import { BoJournalService } from './bo-journal.service';

/**
 * New back office (m12, docs/specs/15-back-office-v3.md) — area « journal »: the routes `admin/bo/journal/…` that the existing
 * `admin/…` routes do not already give. Every route is `@Platform()` + `@RequirePlatformRole(<key of 01 §3.2>)`.
 * The list, the detail and the signed export of the screen are the existing `admin/audit-logs…` routes (`AuditQueryService`).
 */
@Module({ controllers: [BoJournalController], providers: [BoJournalService] })
export class BoJournalModule {}
