import { Module } from '@nestjs/common';
import { BoAiInstructionsService } from './bo-ai-instructions.service';
import { BoAiStatsService } from './bo-ai-stats.service';
import { BoAiController } from './bo-ai.controller';

/**
 * New back office (m12, docs/specs/15-back-office-v3.md) — area « ai »: the routes `admin/bo/ai/…` that the existing
 * `admin/…` routes do not already give. Every route is `@Platform()` + `@RequirePlatformRole(<key of 01 §3.2>)`.
 * The general instructions of every agent (`PlatformSetting ai_instructions`, versioned — read by the prompt builder through
 * `platform-instructions.ts`), the pricing versions as a list, and the figures of Consommation / Coûts / Qualité / Apprentissage.
 */
@Module({ controllers: [BoAiController], providers: [BoAiInstructionsService, BoAiStatsService] })
export class BoAiModule {}
