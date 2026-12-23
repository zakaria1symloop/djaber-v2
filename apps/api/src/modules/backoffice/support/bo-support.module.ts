import { Module } from '@nestjs/common';
import { AdminHealthModule } from '../../admin-ops/health/health.module';
import { SupportModule } from '../../admin-ops/support/support.module';
import { MessagingModule } from '../../messaging/messaging.module';
import { BoSupportController } from './bo-support.controller';
import { BoSupportService } from './bo-support.service';

/**
 * New back office (m12, docs/specs/15-back-office-v3.md) — area « support »: the routes `admin/bo/support/…` that the existing
 * `admin/…` routes do not already give. Every route is `@Platform()` + `@RequirePlatformRole(<key of 01 §3.2>)`.
 */
@Module({ imports: [SupportModule, AdminHealthModule, MessagingModule], controllers: [BoSupportController], providers: [BoSupportService] })
export class BoSupportModule {}
