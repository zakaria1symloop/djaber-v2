// « Journal » of the new back office (docs/specs/15-back-office-v3.md §5.9, BO-07 to BO-07c). The list, the detail of a
// line and the signed export are the existing `admin/audit-logs…` routes (`AuditQueryService`); this service only gives
// the option list of the « Objet » filter: the kinds of record the journal really holds, named in the reader's language.
import { Injectable } from '@nestjs/common';
import type { BoJournalOptionsDto } from '@djaber/shared';
import { prisma } from '@djaber/db';
import { viewerLocale } from '../../../core/i18n/viewer-locale';
import { entityWord } from '../../admin-core/audit-targets';
import { journalEntityOptions } from './bo-journal.rules';

@Injectable()
export class BoJournalService {
  /** `GET /admin/bo/journal/options` — one index-only read of the distinct `AuditLog.entity` values; no row of the journal leaves. */
  async options(): Promise<BoJournalOptionsDto> {
    const rows = await prisma.$queryRaw<{ entity: string }[]>`SELECT DISTINCT "entity" FROM "AuditLog" ORDER BY "entity"`;
    const locale = viewerLocale();
    const l = locale === 'ar' || locale === 'en' ? locale : 'fr';
    return { entities: journalEntityOptions(rows.map((r) => r.entity), (e) => entityWord(e, l), l) };
  }
}
