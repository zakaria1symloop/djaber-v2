import { Module } from '@nestjs/common';
import { AdminHealthModule } from '../../admin-ops/health/health.module';
import { BoSettingsController } from './bo-settings.controller';
import { BoSettingsService } from './bo-settings.service';

/**
 * New back office (m12, docs/specs/15-back-office-v3.md) — area « settings »: the routes `admin/bo/settings/…` that the existing
 * `admin/…` routes do not already give. Every route is `@Platform()` + `@RequirePlatformRole(<key of 01 §3.2>)`.
 * The screens of « Configuration » read the existing plans, credit packs, CMS, settings, team and queues routes first; here:
 * the contents list with its sorts, the activity of the team, the failed jobs across the queues and the removal of one.
 */
@Module({ imports: [AdminHealthModule], controllers: [BoSettingsController], providers: [BoSettingsService] })
export class BoSettingsModule {}
