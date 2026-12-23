import { Module } from '@nestjs/common';
import { AdminModerationModule } from '../../admin-ops/moderation/moderation.module';
import { BoModerationController } from './bo-moderation.controller';
import { BoModerationService } from './bo-moderation.service';

/**
 * New back office (m12, docs/specs/15-back-office-v3.md) — area « moderation »: the routes `admin/bo/moderation/…` that the existing
 * `admin/…` routes do not already give. Every route is `@Platform()` + `@RequirePlatformRole(<key of 01 §3.2>)`.
 * Read routes only; `AdminModerationModule` gives the presenters of the queue (`ModerationService.listBy` / `appealsBy`).
 */
@Module({ imports: [AdminModerationModule], controllers: [BoModerationController], providers: [BoModerationService] })
export class BoModerationModule {}
