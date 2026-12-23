// journey J13v-5 — every audited record type has a readable target in the audit log (12 §Audit log, J13-6 / J13r-10): the
// entity names written by the code are listed from the sources, and a type without an `AUDIT_TARGETS` entry fails here.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { AUDIT_TARGETS, AuditRowLike, auditTargetNames, entityKey, humanEntity, namesFromHistory, snapshotName } from './audit-targets';

const ROOTS = [resolve(__dirname, '../../../src'), resolve(__dirname, '../../../../worker/src')];
const walk = (dir: string): string[] => {
  let out: string[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const n of names) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out = out.concat(walk(p));
    else if (n.endsWith('.ts') && !n.endsWith('.spec.ts')) out.push(p);
  }
  return out;
};

/** `entity: 'X'` (audit.write / auditAdmin / @Audited / auditLog.create) and the positional `log(actor, 'action', 'X', …)` helpers. */
export const auditedEntities = (): Map<string, string> => {
  const found = new Map<string, string>();
  for (const f of ROOTS.flatMap(walk)) {
    const src = readFileSync(f, 'utf8');
    if (!/audit|Audited|log\(/.test(src)) continue;
    for (const m of src.matchAll(/\bentity: '([A-Z][A-Za-z]+)'/g)) found.set(m[1]!, f);
    for (const m of src.matchAll(/\blog\([^;\n]*?(?:'[a-z_]+\.[a-z_.]+'|`[^`\n]*`), '([A-Z][A-Za-z]+)'/g)) found.set(m[1]!, f);
  }
  return found;
};

describe('audit log targets (journey J13v-5)', () => {
  it('lists the audited entity types of the code (sanity)', () => {
    const names = [...auditedEntities().keys()];
    expect(names.length).toBeGreaterThan(40);
    for (const n of ['CashTransaction', 'CashClosing', 'Job', 'DeliveryFeeRule', 'Invitation', 'WebhookEndpoint', 'SavedView', 'Recommendation', 'Membership', 'ModerationRule', 'AiRoute', 'Plan', 'AccountDeletionRequest']) expect(names).toContain(n);
  });

  it('every audited entity type has a readable target (no short id while the record exists)', () => {
    const missing = [...auditedEntities()].filter(([n]) => !AUDIT_TARGETS[n]).map(([n, f]) => `${n} (${f})`);
    expect(missing).toEqual([]);
    for (const [n, spec] of Object.entries(AUDIT_TARGETS)) if (spec.kind === 'named') expect({ n, named: !!(spec.load || spec.fromRow) }).toEqual({ n, named: true });
  });

  const row = (entity: string, entityId: string | null, before: unknown = null, after: unknown = null): AuditRowLike => ({ id: `r-${entity}-${entityId}`, entity, entityId, workspaceId: null, at: new Date('2026-11-19T10:00:00Z'), before, after });

  it('names a record from the row when the id is not a record id (day, capability, report key) or the record is gone', async () => {
    const names = await auditTargetNames(
      [
        row('CashClosing', '2026-11-19'),
        row('AiRoute', 'text'),
        row('ReportSchedule', 'payments'),
        row('PlatformSetting', 'maintenance'),
        row('DeliveryFeeRule', null, null, { written: 69 }),
      ],
      'fr',
    );
    // rows whose id is no record id never reach the database (no loader query)
    {
      expect(names.get('row:r-CashClosing-2026-11-19')).toBe('19 nov. 2026');
      expect(names.get('row:r-AiRoute-text')).toBe('Texte (réponse)');
      expect(names.get('row:r-ReportSchedule-payments')).toBe('Paiements');
      expect(names.get('row:r-PlatformSetting-maintenance')).toBe('maintenance');
      expect(names.get('row:r-DeliveryFeeRule-null')).toBe('Toutes les wilayas');
    }
    const cash = AUDIT_TARGETS.CashTransaction;
    expect(cash?.kind === 'named' && (await cash.fromRow?.(row('CashTransaction', 'x', { description: 'loyer boutique', category: 'rent', type: 'expense', amount: 2000 }), 'fr'))).toBe('loyer boutique · −2 000 DA');
    const rule = AUDIT_TARGETS.ModerationRule;
    expect(rule?.kind === 'named' && (await rule.fromRow?.(row('ModerationRule', 'x', { value: 'contrefaçon' }), 'fr'))).toBe('« contrefaçon »');
    const closing = AUDIT_TARGETS.CashClosing;
    expect(closing?.kind === 'named' && (await closing.fromRow?.(row('CashClosing', '2026-11-19'), 'ar'))).toBe('19 نوفمبر 2026');
  });

  it('a gone record is named from its snapshot: name, masked e-mail, URL host', () => {
    expect(snapshotName({ url: 'https://hooks.example.dz/djaber', events: [] }, null)).toBe('hooks.example.dz/djaber');
    expect(snapshotName(null, { email: 'nadia@boutique.dz', role: 'operator' })).toBe('n•••@boutique.dz');
    expect(snapshotName({ name: 'Vue « à livrer »' }, null)).toBe('Vue « à livrer »');
    expect(snapshotName(null, { failureCount: 3 })).toBeNull();
  });

  // workflow test 22/12 (tester 15/12 point 57): a deleted AI model or preset keeps its name on every row of its history
  it('a gone record is named by the newest row of its history that still holds a name', () => {
    const id = '0b6f1c1e-5a53-4a0e-9a53-0d8f6f7d1a11';
    const names = namesFromHistory([
      { entity: 'AiModel', entityId: id, before: { displayName: 'GPT QA 1512', enabled: false }, after: null },
      { entity: 'AiModel', entityId: id, before: { enabled: true }, after: { enabled: false } },
      { entity: 'AiModel', entityId: id, before: null, after: { displayName: 'GPT QA (ancien nom)' } },
      { entity: 'AgentPreset', entityId: 'p1', before: { name: { fr: 'Vendeur mode', ar: 'بائع أزياء', en: 'Fashion seller' }, key: 'fashion' }, after: null },
      { entity: 'Unit', entityId: 'u1', before: { factor: 2 }, after: { factor: 3 } },
      { entity: 'Unit', entityId: null, before: { name: 'Carton' }, after: null },
    ]);
    expect(names.get(`AiModel:${id}`)).toBe('GPT QA 1512');
    expect(names.get('AgentPreset:p1')).toBe('Vendeur mode');
    expect(names.has('Unit:u1')).toBe(false);
    expect(names.size).toBe(2);
  });
  it('a name stored in the three languages reads by its text, never as an object', () => {
    expect(snapshotName({ name: { fr: 'Pro', ar: 'برو', en: 'Pro' }, slug: 'pro' }, null)).toBe('Pro');
    expect(snapshotName(null, { title: { fr: '', ar: '', en: 'Outage' } })).toBe('Outage');
  });

  // workflow test 22/12 (AUD-002 / AUD-007): « PlatformInvitation · a…@djaber.ai », « AccountDeletionRequest · … » — the kind of
  // record is read in the reader's language, never by the name it has in the database
  it('the kind of a record has a text key, and a kind without text is never shown as it is stored', () => {
    expect(entityKey('AccountDeletionRequest')).toBe('admin.audit.entity.account_deletion_request');
    expect(entityKey('Plan')).toBe('admin.audit.entity.plan');
    expect(humanEntity('PlatformInvitation')).toBe('Platform invitation');
    expect(humanEntity('Job')).toBe('Job');
  });
  it('every audited kind of record has its word in French, Arabic and English', () => {
    const dir = resolve(__dirname, '../../../../../packages/shared/src/i18n/messages');
    for (const l of ['fr', 'ar', 'en']) {
      const texts = JSON.parse(readFileSync(join(dir, `admin-core.${l}.json`), 'utf8')) as Record<string, string>;
      const missing = Object.keys(AUDIT_TARGETS).filter((e) => !texts[entityKey(e)]?.trim());
      expect({ l, missing }).toEqual({ l, missing: [] });
      // a word, not the stored name
      const raw = Object.keys(AUDIT_TARGETS).filter((e) => /[a-z][A-Z]/.test(texts[entityKey(e)] ?? ''));
      expect({ l, raw }).toEqual({ l, raw: [] });
    }
  });
});
