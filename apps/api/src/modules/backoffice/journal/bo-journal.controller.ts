// Routes `admin/bo/journal/…` of the new back office (docs/specs/15-back-office-v3.md §5.9). Every route is `@Platform()`
// + `@RequirePlatformRole` (keys of 01-nest-module-map §3.2).
import { Controller, Get, Query } from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import { BoJournalOptionsQuerySchema } from '@djaber/shared';
import { Platform, RequirePlatformRole } from '../../../core/auth/decorators';
import { BoJournalService } from './bo-journal.service';

class OptionsQ extends createZodDto(BoJournalOptionsQuerySchema) {}

@Controller('admin/bo/journal')
@Platform()
export class BoJournalController {
  constructor(private readonly journal: BoJournalService) {}

  /** The kinds of record the journal holds, named in the reader's language: the options of the « Objet » filter. */
  @Get('options')
  @RequirePlatformRole('admin.audit.read')
  options(@Query() _q: OptionsQ) {
    return this.journal.options();
  }
}
