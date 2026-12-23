import { Module } from '@nestjs/common';
import { BoHomeController } from './bo-home.controller';
import { BoHomeService } from './bo-home.service';

/**
 * New back office (m12, docs/specs/15-back-office-v3.md) — area « home »: `GET admin/bo/home` (what waits for a decision,
 * the platform in four figures) and `GET admin/bo/home/search` (search everywhere). Alerts stay on `GET admin/alerts`.
 */
@Module({ controllers: [BoHomeController], providers: [BoHomeService] })
export class BoHomeModule {}
