// Routes `admin/bo/reports/…` of the new back office (docs/specs/15-back-office-v3.md §5.8, Figma BO-11 … BO-11i): one
// route per tab of « Rapports & statistiques ». Every route is `@Platform()` + `@RequirePlatformRole` (keys of
// 01-nest-module-map §3.2): `admin.overview.read` for the general figures, `admin.ai.read` for the AI, `admin.billing.read`
// for the money of the platform. Parameters are checked by strict zod schemas (anything else ⇒ 422 `VALIDATION_ERROR`).
import { Body, Controller, Get, HttpCode, Post, Query, Req } from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import {
  BoReportsAiQuerySchema,
  BoReportsCustomersQuerySchema,
  BoReportsDeliveryQuerySchema,
  BoReportsExportCreateSchema,
  BoReportsExportsQuerySchema,
  BoReportsOverviewQuerySchema,
  BoReportsRevenueQuerySchema,
  BoReportsSalesQuerySchema,
  BoReportsShopsQuerySchema,
  BoReportsSocialQuerySchema,
} from '@djaber/shared';
import { Idempotent, Platform, RequirePlatformRole } from '../../../core/auth/decorators';
import { actorOf } from '../../admin-ops/admin-ops.util';
import { BoReportsActivityService } from './bo-reports-activity.service';
import { BoReportsExportsService } from './bo-reports-exports.service';
import { BoReportsOrdersService } from './bo-reports-orders.service';

class OverviewQ extends createZodDto(BoReportsOverviewQuerySchema) {}
class ShopsQ extends createZodDto(BoReportsShopsQuerySchema) {}
class SalesQ extends createZodDto(BoReportsSalesQuerySchema) {}
class AiQ extends createZodDto(BoReportsAiQuerySchema) {}
class DeliveryQ extends createZodDto(BoReportsDeliveryQuerySchema) {}
class SocialQ extends createZodDto(BoReportsSocialQuerySchema) {}
class RevenueQ extends createZodDto(BoReportsRevenueQuerySchema) {}
class CustomersQ extends createZodDto(BoReportsCustomersQuerySchema) {}
class ExportsQ extends createZodDto(BoReportsExportsQuerySchema) {}
class ExportCreateDto extends createZodDto(BoReportsExportCreateSchema) {}

@Controller('admin/bo/reports')
@Platform()
export class BoReportsController {
  constructor(
    private readonly orders: BoReportsOrdersService,
    private readonly activity: BoReportsActivityService,
    private readonly exportsService: BoReportsExportsService,
  ) {}

  /** Vue d'ensemble: the platform in twelve figures, the orders per day, one line per shop. */
  @Get('overview')
  @RequirePlatformRole('admin.overview.read')
  overview(@Query() q: OverviewQ) {
    return this.orders.overview(q);
  }

  /** Boutiques: creations, activity and departures; the new shops per week; one line per shop. */
  @Get('shops')
  @RequirePlatformRole('admin.overview.read')
  shops(@Query() q: ShopsQ) {
    return this.orders.shops(q);
  }

  /** Ventes & commandes: the funnel of the orders, one line per wilaya / shop / plan / source. */
  @Get('sales')
  @RequirePlatformRole('admin.overview.read')
  sales(@Query() q: SalesQ) {
    return this.orders.sales(q);
  }

  /** IA: what the AI sells and what it costs, one line per plan / shop / model. */
  @Get('ai')
  @RequirePlatformRole('admin.ai.read')
  ai(@Query() q: AiQ) {
    return this.activity.ai(q);
  }

  /** Livraison: the parcels of every shop, one line per delivery company. */
  @Get('delivery')
  @RequirePlatformRole('admin.overview.read')
  delivery(@Query() q: DeliveryQ) {
    return this.activity.delivery(q);
  }

  /** Réseaux sociaux: messages received and answered, one line per page. */
  @Get('social')
  @RequirePlatformRole('admin.overview.read')
  social(@Query() q: SocialQ) {
    return this.activity.social(q);
  }

  /** Revenus Djaber: what the platform receives, one line per offer. */
  @Get('revenue')
  @RequirePlatformRole('admin.billing.read')
  revenue(@Query() q: RevenueQ) {
    return this.activity.revenue(q);
  }

  /** Clients finaux: the buyers of the shops as counts, one line per wilaya — never a person. */
  @Get('customers')
  @RequirePlatformRole('admin.overview.read')
  customers(@Query() q: CustomersQ) {
    return this.orders.customers(q);
  }

  /** Exports: the platform's export files with who asked for each. */
  @Get('exports')
  @RequirePlatformRole('admin.overview.read')
  exports(@Query() q: ExportsQ, @Req() req: any) {
    return this.exportsService.list(q, actorOf(req));
  }

  /**
   * The table of a report as a CSV file → 202 `{ jobId }`. Leaving with a file asks for more than reading the screen:
   * `admin.overview.write`, or `admin.billing.write` for « Revenus Djaber » (checked per report in the service ⇒ 403).
   */
  @Post('exports')
  @HttpCode(202)
  @Idempotent()
  @RequirePlatformRole('admin.overview.read')
  createExport(@Body() dto: ExportCreateDto, @Req() req: any) {
    return this.exportsService.create(dto, actorOf(req));
  }
}
