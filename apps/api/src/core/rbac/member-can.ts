// What the signed-in member may do, for the `actions` and data a service returns: the same rule as `PermissionGuard`
// (role, section the Owner hid — decision 2026-10-21 —, read-only member), never the role alone.
import { isHidden, isReadPermission } from '@djaber/shared';
import { TenantContext } from '@djaber/db';
import { can, type MerchantPermission } from './permission-matrix';

/** Why the member cannot do `key` (reason code of a disabled action); null = allowed. */
export const memberRefusal = (key: MerchantPermission): 'FORBIDDEN' | 'READ_ONLY_MEMBER' | null => {
  const t = TenantContext.maybe();
  if (!can(t?.role, key) || isHidden(t?.hiddenSections, key)) return 'FORBIDDEN';
  return t?.readOnly && !isReadPermission(key) ? 'READ_ONLY_MEMBER' : null;
};
/** The Owner did not hide the section of `key` from the member (the role is not looked at). */
export const sectionVisible = (key: MerchantPermission): boolean => !isHidden(TenantContext.maybe()?.hiddenSections, key);
