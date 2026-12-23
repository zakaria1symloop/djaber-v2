// Back office V3 — area « shops » (spec 15 §5.2): the routes `admin/bo/shops/…` the existing `admin/…` routes do not give.
// Every route is `@Platform()` + `@RequirePlatformRole` with a key of 01-nest-module-map §3.2.
import { Controller, Get, Param, Query } from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import { BoShopsOrdersQuerySchema, BoShopsPagesQuerySchema } from '@djaber/shared';
import { Platform, RequirePlatformRole } from '../../../core/auth/decorators';
import { BoShopsService } from './bo-shops.service';

class OrdersQ extends createZodDto(BoShopsOrdersQuerySchema) {}
class PagesQ extends createZodDto(BoShopsPagesQuerySchema) {}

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

  /** Pages of one shop (BO-02h): the agent on each page and its figures of the last 30 days — counts only. */
  @Get(':id/pages')
  @RequirePlatformRole('admin.workspaces.read')
  pages(@Param('id') id: string, @Query() q: PagesQ) {
    return this.shops.pages(id, q);
  }
}
