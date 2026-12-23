import { Module } from '@nestjs/common';
import { AdminCoreModule } from '../../admin-core/admin-core.module';
import { BoReportsActivityService } from './bo-reports-activity.service';
import { BoReportsController } from './bo-reports.controller';
import { BoReportsExportsService } from './bo-reports-exports.service';
import { BoReportsOrdersService } from './bo-reports-orders.service';

/**
 * New back office (m12, docs/specs/15-back-office-v3.md §5.8) — area « reports »: the routes `admin/bo/reports/…`, one per
 * tab of « Rapports & statistiques » (overview, shops, sales, ai, delivery, social, revenue, customers) plus the export
 * files (`exports`). Every route is `@Platform()` + `@RequirePlatformRole(<key of 01 §3.2>)`. Reads only, except the
 * booking of an export (a platform job of `AdminJobsService`, from `AdminCoreModule`).
 */
@Module({ imports: [AdminCoreModule], controllers: [BoReportsController], providers: [BoReportsOrdersService, BoReportsActivityService, BoReportsExportsService] })
export class BoReportsModule {}
