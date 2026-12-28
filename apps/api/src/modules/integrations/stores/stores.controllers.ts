// CDC §8.4 (docs/specs/16-store-connectors.md §9, api-contract « Boutiques & ERP »). Merchant routes: `integrations.manage`.
// `/store-sync/*`: called by the plugins, checked by their signature over the raw body.
import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { CreateStoreConnectionSchema, IMPORT_MAX_BYTES, STORE_CONNECTION_HEADER, STORE_SIGNATURE_HEADER, StoreExportSchema, StoreSyncSchema, UpdateStoreConnectionSchema } from '@djaber/shared';
import { Public, RequirePermission } from '../../../core/auth/decorators';
import type { UploadedFile as Incoming } from '../../uploads/image-upload.service';
import { StoresService } from './stores.service';

class CreateStoreConnectionDto extends createZodDto(CreateStoreConnectionSchema as unknown as z.ZodObject<z.ZodRawShape>) {}
class UpdateStoreConnectionDto extends createZodDto(UpdateStoreConnectionSchema) {}
class StoreSyncDto extends createZodDto(StoreSyncSchema) {}
class StoreExportDto extends createZodDto(StoreExportSchema) {}
class EmptyDto extends createZodDto(z.object({}).strict()) {}

@Controller('store-connections')
export class StoreConnectionsController {
  constructor(private readonly stores: StoresService) {}

  @Get()
  @RequirePermission('integrations.manage')
  list() {
    return this.stores.overview();
  }

  /** The answer carries the connection key once. */
  @Post()
  @RequirePermission('integrations.manage')
  create(@Body() dto: CreateStoreConnectionDto) {
    return this.stores.create(dto as never);
  }

  @Get(':id')
  @RequirePermission('integrations.manage')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.stores.get(id);
  }

  @Patch(':id')
  @RequirePermission('integrations.manage')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateStoreConnectionDto) {
    return this.stores.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermission('integrations.manage')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.stores.remove(id);
  }

  @Post(':id/rotate-key')
  @HttpCode(200)
  @RequirePermission('integrations.manage')
  rotateKey(@Param('id', ParseUUIDPipe) id: string, @Body() _dto: EmptyDto) {
    return this.stores.rotateKey(id);
  }

  @Post(':id/sync')
  @HttpCode(202)
  @RequirePermission('integrations.manage')
  sync(@Param('id', ParseUUIDPipe) id: string, @Body() dto: StoreSyncDto) {
    return this.stores.sync(id, dto.full ?? false);
  }

  @Post(':id/issues/:issueId/ignore')
  @HttpCode(200)
  @RequirePermission('integrations.manage')
  ignore(@Param('id', ParseUUIDPipe) id: string, @Param('issueId', ParseUUIDPipe) issueId: string, @Body() _dto: EmptyDto) {
    return this.stores.ignoreIssue(id, issueId);
  }

  /** Sage: article file (CSV, TXT or XLSX). */
  @Post(':id/import-file')
  @HttpCode(202)
  @RequirePermission('integrations.manage')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: IMPORT_MAX_BYTES, files: 1 } }))
  importFile(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Incoming | undefined) {
    return this.stores.importFile(id, file);
  }

  /** Sage: orders to enter there; the orders given are marked. */
  @Post(':id/export-orders')
  @HttpCode(200)
  @RequirePermission('integrations.manage')
  exportOrders(@Param('id', ParseUUIDPipe) id: string, @Body() dto: StoreExportDto) {
    return this.stores.exportOrders(id, dto.all ?? false);
  }
}

@Controller('orders')
export class OrderStoresController {
  constructor(private readonly stores: StoresService) {}

  @Get(':id/stores')
  @RequirePermission('orders.read')
  of(@Param('id', ParseUUIDPipe) id: string) {
    return this.stores.ofOrder(id);
  }
}

@Controller('store-sync')
export class StoreSyncController {
  constructor(private readonly stores: StoresService) {}

  @Public()
  @Post('hello')
  @HttpCode(200)
  hello(@Req() req: any) {
    return this.stores.hello(req.headers[STORE_CONNECTION_HEADER], req.headers[STORE_SIGNATURE_HEADER], req.rawBody);
  }

  @Public()
  @Post('ring')
  @HttpCode(200)
  ring(@Req() req: any) {
    return this.stores.ring(req.headers[STORE_CONNECTION_HEADER], req.headers[STORE_SIGNATURE_HEADER], req.rawBody);
  }
}
