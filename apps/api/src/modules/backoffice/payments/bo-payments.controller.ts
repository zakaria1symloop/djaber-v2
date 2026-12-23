// Routes `admin/bo/payments/…` of the new back office (docs/specs/15-back-office-v3.md §5.5). Every route is `@Platform()`
// + `@RequirePlatformRole` (keys of 01-nest-module-map §3.2).
import { Controller, Get, Query } from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import { BoPaymentsSummaryQuerySchema } from '@djaber/shared';
import { Platform, RequirePlatformRole } from '../../../core/auth/decorators';
import { BoPaymentsService } from './bo-payments.service';

class SummaryQ extends createZodDto(BoPaymentsSummaryQuerySchema) {}

@Controller('admin/bo/payments')
@Platform()
export class BoPaymentsController {
  constructor(private readonly payments: BoPaymentsService) {}

  /** The figures above the tabs of « Paiements »: tab counters, the sentence under the title, the tiles of « Crédits achetés ». */
  @Get('summary')
  @RequirePlatformRole('admin.billing.read')
  summary(@Query() _q: SummaryQ) {
    return this.payments.summary();
  }
}
