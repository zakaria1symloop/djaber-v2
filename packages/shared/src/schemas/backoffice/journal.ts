// New back office (m12, docs/specs/15-back-office-v3.md) — area « journal »: zod schemas and DTO types of the `admin/bo/journal/…` routes.
// Every exported name starts with `BoJournal` (one flat namespace in `@djaber/shared`).
// The list, the detail and the export of the screen are the existing `admin/audit-logs…` routes (`AdminAuditQuerySchema`,
// `AuditLogDto`, `AdminAuditExportSchema` in `../admin` — the origin filter, the sorts and the session of an administrator
// inside a shop were added there). This file holds only what those routes do not give: the option list of « Objet ».
import { z } from 'zod';

/** `GET /admin/bo/journal/options` takes no parameter (an unknown one ⇒ 422). */
export const BoJournalOptionsQuerySchema = z.object({}).strict();
export type BoJournalOptionsQuery = z.infer<typeof BoJournalOptionsQuerySchema>;

/**
 * `GET /admin/bo/journal/options` (`admin.audit.read`) — the kinds of record the journal really holds, each with its name
 * in the reader's language (« Boutique », « Commande », « Demande de suppression de compte »): the options of the
 * « Objet » filter. `value` is what `GET /admin/audit-logs?entity=` takes.
 */
export type BoJournalOptionsDto = { entities: { value: string; label: string }[] };
