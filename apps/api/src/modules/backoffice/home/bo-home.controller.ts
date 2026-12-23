import { Controller, Get, Query } from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import { BoHomeSearchQuerySchema } from '@djaber/shared';
import { Platform, RequirePlatformRole } from '../../../core/auth/decorators';
import { BoHomeService } from './bo-home.service';

class SearchQ extends createZodDto(BoHomeSearchQuerySchema) {}

/** Accueil of the new back office (docs/specs/15-back-office-v3.md §5.1). Every platform role reads it. */
@Controller('admin/bo/home')
@Platform()
export class BoHomeController {
  constructor(private readonly home: BoHomeService) {}

  @Get()
  @RequirePlatformRole('admin.overview.read')
  get() {
    return this.home.home();
  }

  @Get('search')
  @RequirePlatformRole('admin.overview.read')
  search(@Query() q: SearchQ) {
    return this.home.search(q.q);
  }
}
