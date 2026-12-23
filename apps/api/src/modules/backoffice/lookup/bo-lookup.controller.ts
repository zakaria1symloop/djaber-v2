import { Controller, Get, Param, Query } from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import { BoLookupEntitySchema, BoLookupQuerySchema } from '@djaber/shared';
import { Platform, RequirePlatformRole } from '../../../core/auth/decorators';
import { AppException } from '../../../core/errors/app.exception';
import { BoLookupService } from './bo-lookup.service';

class LookupQ extends createZodDto(BoLookupQuerySchema) {}

/**
 * The records a filter of the back office can be set to (docs/specs/15-back-office-v3.md §3 « Filters by relation »).
 * Every platform role reads every list, so every platform role reads the names its filters offer.
 */
@Controller('admin/bo/lookup')
@Platform()
export class BoLookupController {
  constructor(private readonly lookups: BoLookupService) {}

  @Get(':entity')
  @RequirePlatformRole('admin.overview.read')
  list(@Param('entity') entity: string, @Query() q: LookupQ) {
    const parsed = BoLookupEntitySchema.safeParse(entity);
    if (!parsed.success) throw new AppException('NOT_FOUND');
    return this.lookups.lookup(parsed.data, q);
  }
}
