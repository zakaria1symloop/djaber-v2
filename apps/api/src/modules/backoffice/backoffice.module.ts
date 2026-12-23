import { Module } from '@nestjs/common';
import { BoHomeModule } from './home/bo-home.module';
import { BoShopsModule } from './shops/bo-shops.module';
import { BoModerationModule } from './moderation/bo-moderation.module';
import { BoSupportModule } from './support/bo-support.module';
import { BoPaymentsModule } from './payments/bo-payments.module';
import { BoAiModule } from './ai/bo-ai.module';
import { BoSocialModule } from './social/bo-social.module';
import { BoReportsModule } from './reports/bo-reports.module';
import { BoJournalModule } from './journal/bo-journal.module';
import { BoSettingsModule } from './settings/bo-settings.module';
import { BoLookupModule } from './lookup/bo-lookup.module';

/**
 * New back office (m12, docs/specs/15-back-office-v3.md): one sub-module per area of the menu, so the areas are written
 * side by side. The screens read the existing `admin/…` routes first; only what is missing lives here, under `admin/bo/<area>/…`.
 */
@Module({ imports: [BoHomeModule, BoShopsModule, BoModerationModule, BoSupportModule, BoPaymentsModule, BoAiModule, BoSocialModule, BoReportsModule, BoJournalModule, BoSettingsModule, BoLookupModule] })
export class BackofficeModule {}
