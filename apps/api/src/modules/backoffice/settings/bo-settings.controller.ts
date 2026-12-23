// Routes `admin/bo/settings/…` of the new back office (docs/specs/15-back-office-v3.md §5.10). Every route is `@Platform()`
// + `@RequirePlatformRole` (keys of 01-nest-module-map §3.2).
import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import { BoSettingsContentsQuerySchema, BoSettingsDiscardJobSchema, BoSettingsFailedJobsQuerySchema, BoSettingsTeamActivityQuerySchema } from '@djaber/shared';
import { Platform, RequirePlatformRole } from '../../../core/auth/decorators';
import { Admin, type AdminActor } from '../../admin-core/admin.util';
import { BoSettingsService } from './bo-settings.service';

class ContentsQ extends createZodDto(BoSettingsContentsQuerySchema) {}
class TeamActivityQ extends createZodDto(BoSettingsTeamActivityQuerySchema) {}
class FailedJobsQ extends createZodDto(BoSettingsFailedJobsQuerySchema) {}
class DiscardJobDto extends createZodDto(BoSettingsDiscardJobSchema) {}

@Controller('admin/bo/settings')
@Platform()
export class BoSettingsController {
  constructor(private readonly settings: BoSettingsService) {}

  /** « Contenus »: the entries of one type, sortable on every column, with the options of the heading and writer filters. */
  @Get('contents')
  @RequirePlatformRole('admin.cms.read')
  contents(@Query() q: ContentsQ, @Admin() a: AdminActor) {
    return this.settings.contents(q, a);
  }

  /** « Équipe »: the column « Actions 30 j ». */
  @Get('team/activity')
  @RequirePlatformRole('admin.team.read')
  teamActivity(@Query() _q: TeamActivityQ) {
    return this.settings.teamActivity();
  }

  /** « Tâches en échec »: the failed jobs of every queue, filtered by queue and period. */
  @Get('failed-jobs')
  @RequirePlatformRole('admin.health.read')
  failedJobs(@Query() q: FailedJobsQ) {
    return this.settings.failedJobs(q);
  }

  /** Removes one failed job for good (it is not replayed). Running it twice answers 404 the second time: nothing is left to remove. */
  @Post('failed-jobs/:jobId/discard')
  @HttpCode(200)
  @RequirePlatformRole('admin.health.write')
  discard(@Param('jobId') jobId: string, @Body() dto: DiscardJobDto, @Admin() a: AdminActor) {
    return this.settings.discardJob(jobId, dto.queue, a);
  }
}
