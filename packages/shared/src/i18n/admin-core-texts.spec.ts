// Super admin test 22/12 (admin-core, F-11 and its family) — the texts an admin reads on the overview, Workspaces, Users,
// the read-only viewers, Team and the audit log carry no error code, no model name and no field name
// (« (AccountDeletionRequest) », « ADMIN_CANNOT_DEMOTE_SELF · … », « → AuditLog.reason »). The code that FOLLOWS a server
// error message on these screens — « … (CODE) » — is added by the screen, not written in a text (11-error-catalogue,
// 12-screen-states: kept on platform admin screens).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { codeLeaks } from './admin-billing-texts.spec';

/** The screens of the admin-core desk (the billing desk has its own guard; AI routing, CMS and presets are not listed here). */
export const CORE_DESK_PREFIXES = ['admin.overview.', 'admin.alert.', 'admin.ws.', 'admin.users.', 'admin.viewers.', 'admin.team.', 'admin.audit.', 'admin.impersonation.', 'admin.deletion.', 'admin.picker.', 'admin.shell.', 'admin.state.', 'admin.list.', 'admin.reason.'];

describe('admin-core desk texts of the platform admin (super admin test 22/12)', () => {
  it('the detector finds what it is written for on these screens', () => {
    expect(codeLeaks({ 'admin.team.a': 'Demandes de suppression de compte (AccountDeletionRequest)', 'admin.ws.b': 'Raison obligatoire → AuditLog.reason', 'admin.users.c': 'Connexion refusée (AUTH_USER_BLOCKED) · espaces conservés.', 'admin.ws.d': 'Tous les marchands.' }, CORE_DESK_PREFIXES)).toHaveLength(3);
  });
  for (const locale of ['fr', 'ar', 'en']) {
    it(`${locale}: no code, model or field name in a text`, () => {
      const messages = JSON.parse(readFileSync(join(__dirname, 'messages', `admin-core.${locale}.json`), 'utf8')) as Record<string, string>;
      expect(codeLeaks(messages, CORE_DESK_PREFIXES)).toEqual([]);
    });
  }
});
