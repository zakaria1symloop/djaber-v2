// Admin test 22/12 (PRS-004): « Archiver » / « Restaurer » a preset ask a reason in the dialog; the rule is the server's —
// `POST /admin/agent-presets/:id/archive|restore` with a reason under 10 characters answered 200 and wrote the audit line
// with « court ». The reason is checked before anything is read or written (12-screen-states §16, 06 §9).
import type { AuditService } from '../../core/audit/audit.service';
import { PresetAdminService } from './presets.service';

const actor = { userId: 'u_admin', platformRole: 'super_admin', ip: null, userAgent: null } as never;

describe('preset archive / restore — the reason rule lives on the server', () => {
  const write = jest.fn();
  const service = new PresetAdminService({ write } as unknown as AuditService);

  it.each([
    ['a reason of 5 characters', 'court'],
    ['spaces only', '            '],
    ['no reason', undefined],
  ])('%s is refused with ADMIN_REASON_REQUIRED on the field, before the preset is read', async (_label, reason) => {
    for (const archive of [true, false]) {
      await expect(service.archive('preset_that_is_never_read', archive, actor, reason)).rejects.toMatchObject({ code: 'ADMIN_REASON_REQUIRED', fields: { reason: 'validation.length' } });
    }
    expect(write).not.toHaveBeenCalled();
  });
});
