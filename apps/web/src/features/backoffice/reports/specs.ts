// URL contracts of the lists of « Rapports » (docs/specs/15-back-office-v3.md §5.8): one list per tab, filter names = the
// API query names (`admin/bo/reports/<tab>`), sorts = the keys those routes accept. The period (`period` or `from` + `to`)
// is a filter of every report; « Comparer » (`compare`) is a way of reading the page, kept in the URL beside the list.
import {
  BoReportsAiSorts,
  BoReportsCustomersSorts,
  BoReportsDeliverySorts,
  BoReportsExportsSorts,
  BoReportsOverviewSorts,
  BoReportsRevenueSorts,
  BoReportsSalesSorts,
  BoReportsShopsSorts,
  BoReportsSocialSorts,
  BoReportsTabValues,
  type BoReportsReport,
} from '@djaber/shared';
import type { ListSpec } from '@/lib/list-state';

/** The tabs of the screen, in their order (`?tab=`; the first one has no parameter). */
export const BO_REPORTS_TABS = BoReportsTabValues;
/** Every list declares the tabs so that writing a filter, a sort or a page keeps `?tab=`. */
const tabs = BO_REPORTS_TABS.slice(1);
const period = { period: 'text', from: 'date', to: 'date' } as const;
const shop = { workspaceId: 'text', planSlug: 'list' } as const;

/** BO-11 … BO-11h — `GET /admin/bo/reports/<report>`. */
export const BO_REPORTS_LISTS: Record<BoReportsReport, ListSpec> = {
  overview: { filters: { ...period, ...shop, wilayaId: 'list', courier: 'list', platform: 'list' }, sorts: BoReportsOverviewSorts, defaultSort: '-orders', tabs },
  shops: { filters: { ...period, planSlug: 'list', wilayaId: 'list', createdFrom: 'date', createdTo: 'date' }, sorts: BoReportsShopsSorts, defaultSort: '-revenue', tabs },
  sales: { filters: { ...period, ...shop, groupBy: 'text', wilayaId: 'list', source: 'list', courier: 'list' }, sorts: BoReportsSalesSorts, defaultSort: '-orders', tabs },
  ai: { filters: { ...period, ...shop, groupBy: 'text', modelId: 'list', presetId: 'list', platform: 'list' }, sorts: BoReportsAiSorts, defaultSort: '-cost', tabs },
  delivery: { filters: { ...period, ...shop, courier: 'list', wilayaId: 'list', mode: 'list' }, sorts: BoReportsDeliverySorts, defaultSort: '-parcels', tabs },
  social: { filters: { ...period, ...shop, platform: 'list' }, sorts: BoReportsSocialSorts, defaultSort: '-messages', tabs },
  revenue: { filters: { ...period, ...shop, method: 'list', wilayaId: 'list' }, sorts: BoReportsRevenueSorts, defaultSort: '-revenue', tabs },
  customers: { filters: { ...period, ...shop, wilayaId: 'list', platform: 'list', rating: 'list' }, sorts: BoReportsCustomersSorts, defaultSort: '-clients', tabs },
};

/** BO-11i — `GET /admin/bo/reports/exports`; `?sheet=new` opens « Nouvel export ». */
export const BO_REPORTS_EXPORTS_LIST: ListSpec = { filters: { report: 'list', status: 'list', requestedById: 'text', from: 'date', to: 'date' }, sorts: BoReportsExportsSorts, defaultSort: '-createdAt', tabs };

/** The parameters a change of tab keeps: the period and the comparison belong to the screen, the rest to the list left. */
export const BO_REPORTS_CARRIED = ['period', 'from', 'to', 'compare'] as const;
