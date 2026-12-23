// Routes `admin/bo/social/…` of the new back office (docs/specs/15-back-office-v3.md §5.7). Every route is `@Platform()`
// + `@RequirePlatformRole` (keys of 01-nest-module-map §3.2). Reads only: « Libérer la page » is the existing
// `POST /admin/channels/:id/release`.
import { Controller, Get, Param, Query } from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import { BoSocialMetaQuerySchema, BoSocialPageQuerySchema, BoSocialPagesQuerySchema, BoSocialSummaryQuerySchema } from '@djaber/shared';
import { Platform, RequirePlatformRole } from '../../../core/auth/decorators';
import { BoSocialService } from './bo-social.service';

class PagesQ extends createZodDto(BoSocialPagesQuerySchema) {}
class PageQ extends createZodDto(BoSocialPageQuerySchema) {}
class SummaryQ extends createZodDto(BoSocialSummaryQuerySchema) {}
class MetaQ extends createZodDto(BoSocialMetaQuerySchema) {}

@Controller('admin/bo/social')
@Platform()
export class BoSocialController {
  constructor(private readonly social: BoSocialService) {}

  /** The tiles and the tab counters of « Réseaux sociaux ». */
  @Get('summary')
  @RequirePlatformRole('admin.workspaces.read')
  summary(@Query() _q: SummaryQ) {
    return this.social.summary();
  }

  /** The state of the link between Djaber and Meta (BO-10c). */
  @Get('meta')
  @RequirePlatformRole('admin.health.read')
  meta(@Query() _q: MetaQ) {
    return this.social.meta();
  }

  /** Every connected page and account of every shop, with filters by relation, sortable figures (BO-10). */
  @Get('pages')
  @RequirePlatformRole('admin.workspaces.read')
  pages(@Query() q: PagesQ) {
    return this.social.pages(q);
  }

  /** The record of one page (BO-10b). */
  @Get('pages/:id')
  @RequirePlatformRole('admin.workspaces.read')
  page(@Param('id') id: string, @Query() q: PageQ) {
    return this.social.record(id, q);
  }
}
