import { Module } from '@nestjs/common';
import { BoLookupController } from './bo-lookup.controller';
import { BoLookupService } from './bo-lookup.service';

/**
 * New back office (m12, docs/specs/15-back-office-v3.md §3) — `GET admin/bo/lookup/:entity`: the records a relation
 * filter lists (shop, owner, account, team member, offer, wilaya, category, product, page, agent…), searched on the server.
 */
@Module({ controllers: [BoLookupController], providers: [BoLookupService], exports: [BoLookupService] })
export class BoLookupModule {}
