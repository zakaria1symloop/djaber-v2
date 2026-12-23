// Super admin test 22/12 (admin-platform, phase 3b) — the texts an admin reads on Fournisseurs IA, Préréglages, CMS,
// Paramètres plateforme and Jobs & santé carry no error code, no model name and no variable name (« AI_PROVIDER_NO_KEY ·
// fournisseur désactivé », « Routage par capacité (AiRoute) », « les écritures répondent MAINTENANCE_MODE »,
// « (NEXT_PUBLIC_MONITORING_URL) », « idempotence AiToolCall »). The code that FOLLOWS a server error message on these
// screens — « … (CODE) » — is added by the screen, not written in a text (11-error-catalogue: kept on platform admin screens).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { codeLeaks } from './admin-billing-texts.spec';

/** The screens of the admin-platform desk, by catalogue file. */
export const PLATFORM_DESK_PREFIXES: Record<string, string[]> = {
  'admin-core': ['admin.ai.', 'admin.cms.', 'admin.presets.'],
  app: ['adminSettings.', 'adminHealth.'],
};

describe('admin-platform desk texts of the platform admin (super admin test 22/12)', () => {
  it('the detector finds what it is written for on these screens', () => {
    expect(
      codeLeaks(
        {
          'admin.ai.a': 'AI_PROVIDER_NO_KEY · fournisseur désactivé',
          'admin.ai.b': 'Routage par capacité (AiRoute) · le marchand ne choisit jamais le modèle',
          'adminSettings.c': 'Lecture seule + bandeau ; les écritures répondent MAINTENANCE_MODE.',
          'adminHealth.d': 'idempotence AiToolCall ✓',
          'adminHealth.e': 'Adresse du monitoring non configurée sur ce serveur.',
          'admin.cms.f': 'Lettres minuscules a-z, chiffres 0-9 et tirets',
        },
        ['admin.ai.', 'admin.cms.', 'adminSettings.', 'adminHealth.'],
      ),
    ).toEqual(['admin.ai.a: AI_PROVIDER_NO_KEY', 'admin.ai.b: AiRoute', 'adminSettings.c: MAINTENANCE_MODE', 'adminHealth.d: AiToolCall']);
  });
  for (const [file, prefixes] of Object.entries(PLATFORM_DESK_PREFIXES))
    for (const locale of ['fr', 'ar', 'en']) {
      it(`${file}.${locale}: no code, model or variable name in a text`, () => {
        const messages = JSON.parse(readFileSync(join(__dirname, 'messages', `${file}.${locale}.json`), 'utf8')) as Record<string, string>;
        expect(codeLeaks(messages, prefixes)).toEqual([]);
      });
    }
});
