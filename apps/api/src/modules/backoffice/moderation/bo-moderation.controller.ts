// New back office — area « moderation » (docs/specs/15-back-office-v3.md §5.3): `GET /admin/bo/moderation/…`.
// Read routes only, every one `@Platform()` + `@RequirePlatformRole('admin.moderation.read')` (01 §3.2: held by every platform
// role). The decisions keep their own audited routes under `admin/moderation/…`, `admin/reports/…` and `admin/workspaces/…`.
import { Controller, Get, Query, Req } from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import { BoModerationAppealsQuerySchema, BoModerationDecisionsQuerySchema, BoModerationProductsQuerySchema, BoModerationRulesQuerySchema, BoModerationShopsQuerySchema } from '@djaber/shared';
import { Platform, RequirePlatformRole } from '../../../core/auth/decorators';
import { canPlatform } from '../../../core/rbac/permission-matrix';
import { actorOf } from '../../admin-ops/admin-ops.util';
import { BoModerationService } from './bo-moderation.service';

class ProductsQueryDto extends createZodDto(BoModerationProductsQuerySchema) {}
class DecisionsQueryDto extends createZodDto(BoModerationDecisionsQuerySchema) {}
class AppealsQueryDto extends createZodDto(BoModerationAppealsQuerySchema) {}
class ShopsQueryDto extends createZodDto(BoModerationShopsQuerySchema) {}
class RulesQueryDto extends createZodDto(BoModerationRulesQuerySchema) {}

/** The row actions are described for the role that asks (greyed with a reason for a role that only reads). */
const canWrite = (req: any) => canPlatform(req.user?.platformRole, 'admin.moderation.write');

@Controller('admin/bo/moderation')
@Platform()
export class BoModerationController {
  constructor(private readonly service: BoModerationService) {}

  @Get('summary')
  @RequirePlatformRole('admin.moderation.read')
  summary() {
    return this.service.summary();
  }

  @Get('products')
  @RequirePlatformRole('admin.moderation.read')
  products(@Query() q: ProductsQueryDto, @Req() req: any) {
    return this.service.products(q, canWrite(req));
  }

  @Get('decisions')
  @RequirePlatformRole('admin.moderation.read')
  decisions(@Query() q: DecisionsQueryDto, @Req() req: any) {
    return this.service.decisions(q, canWrite(req));
  }

  @Get('appeals')
  @RequirePlatformRole('admin.moderation.read')
  appeals(@Query() q: AppealsQueryDto, @Req() req: any) {
    return this.service.appeals(q, actorOf(req), canWrite(req));
  }

  @Get('shops')
  @RequirePlatformRole('admin.moderation.read')
  shops(@Query() q: ShopsQueryDto) {
    return this.service.shops(q);
  }

  @Get('rules')
  @RequirePlatformRole('admin.moderation.read')
  rules(@Query() q: RulesQueryDto) {
    return this.service.rules(q);
  }
}
