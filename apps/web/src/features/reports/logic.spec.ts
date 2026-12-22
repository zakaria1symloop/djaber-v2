import { formatNumber, REPORT_DEFINITIONS, SIMPLE_MODE_REPORTS } from '@djaber/shared';
import { describe, expect, it } from 'vitest';
import type { JobDto } from '@/lib/jobs';
import { cellText, chartForm, columnHeader, cutListOptions, daysLeft, filterEntityName, jobView, rowHref, visibleColumns } from './logic';

const t = Object.assign((key: string, p?: Record<string, string | number>) => (p ? `${key}(${Object.entries(p).map(([k, v]) => `${k}=${v}`).join(',')})` : key), { has: (k: string) => k.startsWith('enum.') || k.startsWith('report.') });
const NOW = Date.parse('2026-10-05T10:00:00Z');
const job = (o: Partial<JobDto>): JobDto => ({ id: 'j1', kind: 'export', status: 'running', progress: 64, total: 12480, result: null, resultUrl: null, error: null, createdAt: '2026-10-05T09:00:00Z', updatedAt: '2026-10-05T09:00:00Z', expiresAt: null, ...o });

describe('Exports récents rows (12 §24, AT-RPT-01)', () => {
  const result = { kind: 'report', reportKey: 'inventory_variances', from: '2026-09-01', to: '2026-10-05', format: 'xlsx', rows: 12480 };
  it('EN COURS n % with the report, the period and the format', () => {
    const v = jobView(job({ result }), t, 'fr', NOW);
    expect(v.state).toBe('running');
    expect(v.pill).toBe('reports.jobs.running(pct=64)');
    expect(v.title).toMatch(/^report\.inventory_variances\.title · 01 sept\.? → 05 oct\.? · XLSX$/);
    expect(v.meta).toBe('reports.jobs.rows(count=12480)');
  });
  it('PRÊT · expire dans n j, then EXPIRÉ', () => {
    expect(jobView(job({ status: 'done', result, expiresAt: '2026-10-11T09:00:00Z', resultUrl: 'u' }), t, 'fr', NOW).pill).toBe('reports.jobs.ready(days=6)');
    expect(jobView(job({ status: 'done', result, expiresAt: '2026-10-04T09:00:00Z' }), t, 'fr', NOW).state).toBe('expired');
    expect(daysLeft('2026-10-06T09:00:00Z', NOW)).toBe(1);
  });
  it('ÉCHEC with the error code; ANNULÉ; generic exports', () => {
    expect(jobView(job({ status: 'failed', error: { code: 'REPORT_EXPORT_FAILED', message: 'x', ref: 'r' } as JobDto['error'] }), t, 'fr', NOW).pill).toBe('reports.jobs.failed(code=REPORT_EXPORT_FAILED)');
    expect(jobView(job({ status: 'cancelled' }), t, 'fr', NOW).state).toBe('cancelled');
    const g = jobView(job({ status: 'done', total: null }), t, 'fr', NOW);
    expect(g.title).toMatch(/^reports\.jobs\.generic/);
    expect(g.meta).toBeNull();
    // snapshot report: no period
    expect(jobView(job({ result: { ...result, from: null, to: null } }), t, 'fr', NOW).title).toContain('reports.jobs.snapshot');
  });
  it('journeys 16/11 J11-7 (d): a Caisse / Ventes export is named by its kind with its rows; same-minute files say the same days', () => {
    const tk = Object.assign((key: string, p?: Record<string, string | number>) => t(key, p), { has: (k: string) => k.startsWith('notification.value.exportKind.') || k.startsWith('report.') });
    const v = jobView(job({ status: 'done', total: null, result: { kind: 'cash', rows: 22, format: 'xlsx' }, expiresAt: '2026-10-12T09:59:58Z', resultUrl: 'u' }), tk, 'fr', NOW);
    expect(v.title).toMatch(/^notification\.value\.exportKind\.cash · .+ · XLSX$/);
    expect(v.meta).toBe('reports.jobs.rows(count=22)');
    // 7 days minus a few seconds of clock difference: 7, never 8
    expect(daysLeft('2026-10-12T10:00:03Z', NOW)).toBe(7);
    expect(daysLeft('2026-10-12T09:59:57Z', NOW)).toBe(7);
  });
});

describe('report template cells', () => {
  const def = REPORT_DEFINITIONS.sales_by_product;
  it('hides cost / margin columns in simple stock mode', () => {
    expect(visibleColumns(def, 'simple').map((c) => c.key)).not.toContain('margin');
    expect(visibleColumns(def, 'advanced').map((c) => c.key)).toContain('margin');
  });
  it('formats each column type and links rows', () => {
    const col = (key: string) => def.columns.find((c) => c.key === key)!;
    expect(cellText(col('grossSales'), 96000, t, 'fr')).toBe('96 000');
    expect(cellText(col('grossSales'), -1638, t, 'fr')).toBe(`−${formatNumber(1638)}`); // J07-11: the true minus sign
    expect(cellText(col('marginPct'), 46.7, t, 'fr')).toBe('46,7 %');
    expect(cellText(col('product'), null, t, 'fr')).toBe('—');
    const pay = REPORT_DEFINITIONS.payments.columns.find((c) => c.key === 'method')!;
    // UX-052: « Espèces » for cash at the counter, « COD » for cash collected on an order
    expect(cellText(pay, 'cash', t, 'fr')).toBe('report.paymentMethod.cash');
    expect(cellText(pay, 'cod', t, 'fr')).toBe('report.paymentMethod.cod');
    expect(columnHeader(col('grossSales'), t)).toBe('report.col.grossSales (DA)');
    expect(rowHref({ _ref: { type: 'product', id: 'p1' } })).toBe('/products/p1');
    expect(rowHref({ _ref: { type: 'supplier', id: 's1' } })).toBe('/suppliers?sheet=s1');
    expect(rowHref({})).toBeNull();
  });
  it('picks the chart form of a report', () => {
    expect(chartForm(REPORT_DEFINITIONS.sales_by_period)).toBe('time');
    expect(chartForm(REPORT_DEFINITIONS.sales_by_category)).toBe('donut');
    expect(chartForm(REPORT_DEFINITIONS.sales_by_product)).toBe('ranking');
    expect(chartForm(REPORT_DEFINITIONS.cash_register)).toBeNull();
    expect(SIMPLE_MODE_REPORTS).toHaveLength(10);
  });
});

describe('client rows 85 / 87 — report filters (workflow test 20/12: NUM-024, NUM-026)', () => {
  it('row 87: the filter names the client / product / supplier of the URL — just picked, or read back after a reload', () => {
    // right after the choice: the picked entity, before any reading
    expect(filterEntityName('c1', { id: 'c1', name: 'Rania Filtre' }, undefined)).toBe('Rania Filtre');
    // after a reload nothing is picked: the name read back by id
    expect(filterEntityName('c1', null, 'Rania Filtre')).toBe('Rania Filtre');
    // the URL changed to another entity (back / shared link): the old pick is not shown for it
    expect(filterEntityName('c2', { id: 'c1', name: 'Rania Filtre' }, 'Meriem Filtre')).toBe('Meriem Filtre');
    // still being read, or deleted since: no name (the filter says « 1 sélectionné »)
    expect(filterEntityName('c1', null, undefined)).toBeNull();
    expect(filterEntityName('c1', null, null)).toBeNull();
    // no filter
    expect(filterEntityName('', { id: 'c1', name: 'Rania Filtre' }, 'x')).toBeNull();
  });
  it('row 85: a list cut by the server says how many exist; the chosen entity stays an option outside the page shown', () => {
    const rows = [{ id: 's1', name: 'Fournisseur 001' }, { id: 's2', name: 'Fournisseur 002' }];
    // the whole list is shown: no hint
    expect(cutListOptions(rows, 2, null)).toEqual({ options: rows, more: 0 });
    // 2 shown of 105: the hint gets the total
    expect(cutListOptions(rows, 105, null).more).toBe(105);
    // the chosen supplier is past the page (or left out by the search): first option, once
    expect(cutListOptions(rows, 105, { id: 's104', name: 'Fournisseur 104' }).options.map((o) => o.id)).toEqual(['s104', 's1', 's2']);
    expect(cutListOptions(rows, 105, { id: 's2', name: 'Fournisseur 002' }).options.map((o) => o.id)).toEqual(['s1', 's2']);
    // a search with no result keeps the chosen one
    expect(cutListOptions([], 0, { id: 's104', name: 'Fournisseur 104' })).toEqual({ options: [{ id: 's104', name: 'Fournisseur 104' }], more: 0 });
  });
});
