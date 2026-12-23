import { Module } from '@nestjs/common';
import { BoShopsController } from './bo-shops.controller';
import { BoShopsService } from './bo-shops.service';

/**
 * New back office (m12, docs/specs/15-back-office-v3.md) — area « shops »: the routes `admin/bo/shops/…` that the existing
 * `admin/…` routes do not already give. Every route is `@Platform()` + `@RequirePlatformRole(<key of 01 §3.2>)`.
 */
@Module({ controllers: [BoShopsController], providers: [BoShopsService] })
export class BoShopsModule {}
