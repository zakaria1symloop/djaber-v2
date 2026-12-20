// ORD-13 « Commandes non finalisées » (PV-DJABER-02 R5, client rows 55 / 88): the customers who wanted something and have no order.
// Read `orders.read`, actions `orders.write` (every member, like the orders themselves). Literal paths before `:id`.
import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import { UnfinishedOrdersQuerySchema } from '@djaber/shared';
import { Audited, RequirePermission } from '../../core/auth/decorators';
import { UnfinishedOrderService } from '../messaging/unfinished-order.service';

class UnfinishedOrdersQueryDto extends createZodDto(UnfinishedOrdersQuerySchema) {}

@Controller('orders/unfinished')
export class UnfinishedOrdersController {
  constructor(private readonly unfinished: UnfinishedOrderService) {}

  @Get()
  @RequirePermission('orders.read')
  list(@Query() q: UnfinishedOrdersQueryDto) {
    return this.unfinished.list(q);
  }

  @Get('stats')
  @RequirePermission('orders.read')
  stats() {
    return this.unfinished.stats();
  }

  /** the new-order form filled with what the customer gave (nothing is written) */
  @Get(':id/draft')
  @RequirePermission('orders.write')
  draft(@Param('id', ParseUUIDPipe) id: string) {
    return this.unfinished.draft(id);
  }

  @Post(':id/handle')
  @HttpCode(200)
  @RequirePermission('orders.write')
  @Audited({ entity: 'UnfinishedOrder', action: 'unfinished_order.handle' })
  handle(@Param('id', ParseUUIDPipe) id: string) {
    return this.unfinished.handle(id, true);
  }

  @Post(':id/reopen')
  @HttpCode(200)
  @RequirePermission('orders.write')
  @Audited({ entity: 'UnfinishedOrder', action: 'unfinished_order.reopen' })
  reopen(@Param('id', ParseUUIDPipe) id: string) {
    return this.unfinished.handle(id, false);
  }
}
