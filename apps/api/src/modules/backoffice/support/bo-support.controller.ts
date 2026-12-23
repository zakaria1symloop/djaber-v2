// Back office V3 — area « support » (spec 15 §5.4): the routes `admin/bo/support/…` the existing `admin/…` routes do not give.
// Every route is `@Platform()` + `@RequirePlatformRole` with a key of 01-nest-module-map §3.2.
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import { BoSupportCannedQuerySchema, BoSupportDeletionsQuerySchema, BoSupportIncidentsQuerySchema, BoSupportTicketPrioritySchema } from '@djaber/shared';
import { Platform, RequirePlatformRole } from '../../../core/auth/decorators';
import { actorOf } from '../../admin-ops/admin-ops.util';
import { BoSupportService } from './bo-support.service';

class CannedQ extends createZodDto(BoSupportCannedQuerySchema) {}
class DeletionsQ extends createZodDto(BoSupportDeletionsQuerySchema) {}
class IncidentsQ extends createZodDto(BoSupportIncidentsQuerySchema) {}
class PriorityDto extends createZodDto(BoSupportTicketPrioritySchema) {}

@Controller('admin/bo/support')
@Platform()
export class BoSupportController {
  constructor(private readonly support: BoSupportService) {}

  /** Counters of the four tabs (« Tickets 31 · Réponses types 18 · … ») and of their header sentences. */
  @Get('summary')
  @RequirePlatformRole('admin.support.read')
  summary(@Req() req: any) {
    return this.support.summary(actorOf(req));
  }

  /** The canned replies with their use over the last 30 days; `meta.used30d` = the uses of the listed replies. */
  @Get('canned-replies')
  @RequirePlatformRole('admin.support.read')
  cannedReplies(@Query() q: CannedQ) {
    return this.support.cannedReplies(q);
  }

  /** Account-deletion and data-deletion requests in one list; a customer's phone or sender id leaves masked. */
  @Get('deletions')
  @RequirePlatformRole('admin.deletion.read')
  deletions(@Query() q: DeletionsQ, @Req() req: any) {
    return this.support.deletions(q, actorOf(req));
  }

  /** The incidents of the public status page: search on the title, filters, sort. */
  @Get('incidents')
  @RequirePlatformRole('admin.health.read')
  incidents(@Query() q: IncidentsQ) {
    return this.support.incidents(q);
  }

  /** Changes the priority of a ticket (audited `support.priority`); a closed ticket ⇒ 409 `TICKET_CLOSED`. */
  @Post('tickets/:id/priority')
  @HttpCode(200)
  @RequirePlatformRole('admin.support.write')
  priority(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PriorityDto, @Req() req: any) {
    return this.support.setPriority(id, dto.priority, actorOf(req));
  }
}
