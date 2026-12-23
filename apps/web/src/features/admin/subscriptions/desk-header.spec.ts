// ADM-05 header (super admin test 22/12 SUB-014): the accounting export is a finance write — 01-nest-module-map §3.2
// `admin.billing.write` (finance, super_admin) = « … invoices `mark-paid` + export … ». Support, moderator and the
// read-only role read the desk and get no button; the route refuses them (integration: m10/admin-billing).
import { PLATFORM_PERMISSIONS, platformCan, type PlatformPermission, type PlatformRoleName } from '@djaber/shared';
import { describe, expect, it } from 'vitest';
import { DESK_HEADER_PERMISSION, deskHeaderActions } from './logic';

const ROLES: PlatformRoleName[] = ['super_admin', 'finance', 'support', 'moderator', 'read'];
const as = (role: PlatformRoleName) => (key: PlatformPermission) => platformCan(role, key);

describe('« Abonnements » — header buttons per platform role', () => {
  it('finance and super admin: export, new subscription, manual payment — in that order', () => {
    expect(deskHeaderActions(as('super_admin'))).toEqual(['export', 'create', 'pay']);
    expect(deskHeaderActions(as('finance'))).toEqual(['export', 'create', 'pay']);
  });

  it.each(['support', 'moderator', 'read'] as const)('%s reads the desk and gets no header button, the export included', (role) => {
    expect(platformCan(role, 'admin.billing.read')).toBe(true);
    expect(deskHeaderActions(as(role))).toEqual([]);
  });

  it('the export asks for the write permission, the one the route asks for', () => {
    expect(DESK_HEADER_PERMISSION.export).toBe('admin.billing.write');
    expect(ROLES.filter((r) => deskHeaderActions(as(r)).includes('export'))).toEqual([...PLATFORM_PERMISSIONS['admin.billing.write']]);
  });
});
