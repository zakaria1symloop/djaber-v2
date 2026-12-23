import type { AdminOverviewDto } from '@djaber/shared';

/**
 * The « comptes marchands » tile of the admin overview (ADM-01 « users », 03 §19): what it draws from the answer of
 * `GET /admin/analytics`. No answer yet — first load, or a new period being read — draws « — » without a sub-line, like the
 * five other tiles (workflow test 22/12, ADW-001: the case read the tile right after it changed the period).
 */
export const accountsTile = (kpis: Pick<AdminOverviewDto['kpis'], 'users'> | undefined, num: (n: number) => string): { value: string; newInPeriod: number | null } =>
  kpis?.users ? { value: num(kpis.users.total), newInPeriod: kpis.users.newInPeriod } : { value: '—', newInPeriod: null };
