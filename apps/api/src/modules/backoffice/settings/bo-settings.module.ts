import { Module } from '@nestjs/common';

/**
 * New back office (m12, docs/specs/15-back-office-v3.md) — area « settings »: the routes `admin/bo/settings/…` that the existing
 * `admin/…` routes do not already give. Every route is `@Platform()` + `@RequirePlatformRole(<key of 01 §3.2>)`.
 */
@Module({})
export class BoSettingsModule {}
