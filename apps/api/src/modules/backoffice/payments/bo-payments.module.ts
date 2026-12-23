import { Module } from '@nestjs/common';
import { BoPaymentsController } from './bo-payments.controller';
import { BoPaymentsService } from './bo-payments.service';

/**
 * New back office (m12, docs/specs/15-back-office-v3.md) — area « payments »: the routes `admin/bo/payments/…` that the existing
 * `admin/…` routes do not already give. Every route is `@Platform()` + `@RequirePlatformRole(<key of 01 §3.2>)`.
 * The lists of the screen are the existing billing routes (filters and sorts added there, `AdminBillingCatalogService`).
 */
@Module({ controllers: [BoPaymentsController], providers: [BoPaymentsService] })
export class BoPaymentsModule {}
