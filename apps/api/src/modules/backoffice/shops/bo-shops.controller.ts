// Back office V3 — area « shops » (spec 15 §5.2): the routes `admin/bo/shops/…` the existing `admin/…` routes do not give.
// Every route is `@Platform()` + `@RequirePlatformRole` with a key of 01-nest-module-map §3.2.
import { Controller, Get, Param, Query } from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import { BoShopsOrdersQuerySchema } from '@djaber/shared';
import { Platform, RequirePlatformRole } from '../../../core/auth/decorators';
import { BoShopsService } from './bo-shops.service';

class OrdersQ extends createZodDto(BoShopsOrdersQuerySchema) {}

@Controller('admin/bo/shops')
@Platform()
export class BoShopsController {
  constructor(private readonly shops: BoShopsService) {}

  /** Orders of one shop: figures of the period in `meta.stats`, rows without the customer's name or phone. */
  @Get(':id/orders')
  @RequirePlatformRole('admin.workspaces.read')
  orders(@Param('id') id: string, @Query() q: OrdersQ) {
    return this.shops.orders(id, q);
  }
}
