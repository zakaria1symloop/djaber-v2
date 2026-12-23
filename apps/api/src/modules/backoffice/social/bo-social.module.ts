import { Module } from '@nestjs/common';
import { BoSocialController } from './bo-social.controller';
import { BoSocialService } from './bo-social.service';

/**
 * New back office (m12, docs/specs/15-back-office-v3.md) — area « social »: the routes `admin/bo/social/…` that the existing
 * `admin/…` routes do not already give. Every route is `@Platform()` + `@RequirePlatformRole(<key of 01 §3.2>)`.
 * Reads only (list of the connected pages, record of a page, tiles, link with Meta); « Libérer la page » stays
 * `POST /admin/channels/:id/release` (`AdminWorkspacesService`).
 */
@Module({ controllers: [BoSocialController], providers: [BoSocialService] })
export class BoSocialModule {}
