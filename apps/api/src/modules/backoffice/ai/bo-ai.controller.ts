// Routes `admin/bo/ai/…` of the new back office (docs/specs/15-back-office-v3.md §5.6). Every route is `@Platform()` +
// `@RequirePlatformRole` (keys of 01-nest-module-map §3.2): `admin.ai.read` to read, `admin.ai.write` to change the
// general instructions. The providers, models, routes, the calculator and the agent templates keep their `admin/…` routes.
import { Body, Controller, Get, HttpCode, Post, Put, Query, Req } from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import { BoAiCostsQuerySchema, BoAiInstructionsRestoreSchema, BoAiInstructionsSaveSchema, BoAiLearningQuerySchema, BoAiPricingVersionsQuerySchema, BoAiQualityQuerySchema, BoAiUsageQuerySchema } from '@djaber/shared';
import { Platform, RequirePlatformRole } from '../../../core/auth/decorators';
import { actorOf } from '../../admin-ops/admin-ops.util';
import { BoAiInstructionsService } from './bo-ai-instructions.service';
import { BoAiStatsService } from './bo-ai-stats.service';

class SaveInstructionsDto extends createZodDto(BoAiInstructionsSaveSchema) {}
class RestoreInstructionsDto extends createZodDto(BoAiInstructionsRestoreSchema) {}
class PricingVersionsQ extends createZodDto(BoAiPricingVersionsQuerySchema) {}
class UsageQ extends createZodDto(BoAiUsageQuerySchema) {}
class CostsQ extends createZodDto(BoAiCostsQuerySchema) {}
class QualityQ extends createZodDto(BoAiQualityQuerySchema) {}
class LearningQ extends createZodDto(BoAiLearningQuerySchema) {}

@Controller('admin/bo/ai')
@Platform()
export class BoAiController {
  constructor(
    private readonly instructions: BoAiInstructionsService,
    private readonly stats: BoAiStatsService,
  ) {}

  /** The general instructions every agent follows: the text in force, who saved it, the last 20 versions. */
  @Get('instructions')
  @RequirePlatformRole('admin.ai.read')
  getInstructions() {
    return this.instructions.get();
  }

  /** Saves the text as a new version (reason ≥ 10; a save made on an older `version` ⇒ 409 CONFLICT). Audited `setting.update`. */
  @Put('instructions')
  @RequirePlatformRole('admin.ai.write')
  saveInstructions(@Body() dto: SaveInstructionsDto, @Req() req: any) {
    return this.instructions.save(dto, actorOf(req));
  }

  /** The text of an older version becomes the newest version (reason ≥ 10; unknown version ⇒ 404). Audited `setting.update`. */
  @Post('instructions/restore')
  @HttpCode(200)
  @RequirePlatformRole('admin.ai.write')
  restoreInstructions(@Body() dto: RestoreInstructionsDto, @Req() req: any) {
    return this.instructions.restore(dto, actorOf(req));
  }

  /** Every pricing version (exchange rate, price of a credit, credits per action), the one in force marked. */
  @Get('pricing-versions')
  @RequirePlatformRole('admin.ai.read')
  pricingVersions(@Query() q: PricingVersionsQ) {
    return this.stats.pricingVersions(q);
  }

  /** Calls, tokens and credits over the period, one line per day / model / use / shop / plan; `meta`: totals and the series per day. */
  @Get('usage')
  @RequirePlatformRole('admin.ai.read')
  usage(@Query() q: UsageQ) {
    return this.stats.usage(q);
  }

  /** What the AI costs Djaber against what the shops paid in credits, one line per model / use / provider / shop / plan / day. */
  @Get('costs')
  @RequirePlatformRole('admin.ai.read')
  costs(@Query() q: CostsQ) {
    return this.stats.costs(q);
  }

  /** How the answers to customers ended, one line per shop / agent / model; `meta`: totals and the reported answers by reason. */
  @Get('quality')
  @RequirePlatformRole('admin.ai.read')
  quality(@Query() q: QualityQ) {
    return this.stats.quality(q);
  }

  /** What the agents raised to their shop and what the shop did with it, one line per shop / agent. */
  @Get('learning')
  @RequirePlatformRole('admin.ai.read')
  learning(@Query() q: LearningQ) {
    return this.stats.learning(q);
  }
}
