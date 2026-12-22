// 09-code-conventions §2.1 — wire format: { error: { code, message, params, fields, details, ref } }
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { ZodValidationException } from 'nestjs-zod';
import { ZodError } from 'zod';
import { Prisma } from '@djaber/db';
import { formatDate, formatDateTime, formatNumber, isAppLocale } from '@djaber/shared';
import { AppException } from './app.exception';
import { I18nService } from '../i18n/i18n.service';

const fieldsOf = (err: ZodError) => {
  const fields: Record<string, string> = {};
  for (const issue of err.issues) {
    const path = issue.path.join('.') || '_';
    // messages written by the shared validators are already `validation.*` keys
    fields[path] ??= issue.message.startsWith('validation.') ? issue.message : 'validation.invalid';
  }
  return fields;
};

/**
 * full-test 15/11 SALES-CASH-10: a day in a message is written as the screens write it (« 01 nov. 2026 »), never
 * `2026-11-01`; `params` keep the ISO value for the clients that format it themselves.
 */
// workflow test 22/12 (ADW-013): « Suppression programmée le 2027-01-21T10:22:47.109Z » — the instants of a scheduled deletion too
const DATE_PARAMS = new Set(['date', 'deadline', 'at', 'scheduledAt']);
/** quantities a message may show on their own (never inside a plural block — `app-exception.filter.spec.ts` checks it) */
export const NUMBER_PARAMS = new Set(['max', 'limit', 'current', 'available', 'balance', 'ordered', 'received']);
// run of 22/12 (PFS-007, PFS-006): « Maintenance en cours jusqu'à 2026-12-22T14:11:00.000Z » — the end of a window is a day AND
// an hour, written as the screens write them (Africa/Algiers, rule 11); `params.until` keeps the ISO instant for the clients
export const INSTANT_PARAMS = new Set(['until']);
export const readableDates = (params: Record<string, string | number>, locale: string): Record<string, string | number> =>
  Object.fromEntries(
    Object.entries(params).map(([k, v]) => {
      if (INSTANT_PARAMS.has(k) && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v)) return [k, formatDateTime(v, isAppLocale(locale) ? locale : 'fr') || v];
      return [k, DATE_PARAMS.has(k) && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? formatDate(v.length === 10 ? `${v}T12:00:00Z` : v, isAppLocale(locale) ? locale : 'fr') : v];
    }),
  );
/**
 * What a message shows of its params: days as the screens write them, and quantities with their thousands separator
 * (workflow test 22/12, ADW-009: « Geste limité à 1000 crédits » beside a field that reads « 1 000 »). `params` of the
 * envelope keep the stored values.
 */
export const readableParams = (params: Record<string, string | number>, locale: string): Record<string, string | number> =>
  Object.fromEntries(Object.entries(readableDates(params, locale)).map(([k, v]) => [k, NUMBER_PARAMS.has(k) && typeof v === 'number' && Number.isInteger(v) && Math.abs(v) >= 1000 ? formatNumber(v) : v]));

/**
 * Two actions in the same instant that the database settles (04 §11): unique value taken meanwhile (P2002), deadlock / write conflict
 * (P2034, 40P01, 40001) ⇒ 409 CONFLICT; the row to change was removed meanwhile (P2025) ⇒ 404 NOT_FOUND. They answered 500.
 */
export const databaseRace = (err: unknown): 'CONFLICT' | 'NOT_FOUND' | null => {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return null;
  if (err.code === 'P2002' || err.code === 'P2034') return 'CONFLICT';
  if (err.code === 'P2025') return 'NOT_FOUND';
  if (err.code === 'P2010' && ['40P01', '40001'].includes(String(err.meta?.code ?? ''))) return 'CONFLICT';
  return null;
};

@Catch()
export class AppExceptionFilter implements ExceptionFilter {
  private readonly log = new Logger(AppExceptionFilter.name);
  constructor(private readonly i18n: I18nService) {}

  catch(err: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse();
    const req = host.switchToHttp().getRequest();
    const locale: string = req.locale ?? 'fr';
    const ref: string = req.id ?? 'unknown';
    const body = (
      code: string,
      params: Record<string, string | number>,
      fields: Record<string, string>,
      details: unknown,
    ) => ({
      error: {
        code,
        message: this.i18n.t(locale, `error.${code}`, { ...readableParams(params, locale), ref }),
        params,
        fields,
        details: details ?? null,
        ref,
      },
    });

    if (err instanceof AppException) {
      if (err.code === 'RATE_LIMITED' && err.params.retryAfter) {
        res.setHeader('Retry-After', String(err.params.retryAfter));
      }
      return res.status(err.getStatus()).json(body(err.code, err.params, err.fields, err.details));
    }
    if (err instanceof ZodValidationException) {
      return res.status(422).json(body('VALIDATION_ERROR', {}, fieldsOf(err.getZodError()), null));
    }
    if (err instanceof ZodError) {
      return res.status(422).json(body('VALIDATION_ERROR', {}, fieldsOf(err), null));
    }
    if (err instanceof HttpException) {
      // full-test 15/11 PRODUCTS-08 / HOME-13: a malformed id in the path (`ParseUUIDPipe`) names no record — 404 like an
      // unknown id, so the screen shows « Introuvable » instead of a « Réessayer » that can never succeed
      if (err.getStatus() === 400 && /^Validation failed \(uuid[ )]/.test(err.message)) return res.status(404).json(body('NOT_FOUND', {}, {}, null));
      const status = err.getStatus();
      const code =
        status === 401
          ? 'UNAUTHORIZED'
          : status === 403
            ? 'FORBIDDEN'
            : status === 404
              ? 'NOT_FOUND'
              : status === 413
                ? 'UPLOAD_TOO_LARGE'
                : status === 429
                  ? 'RATE_LIMITED'
                  : 'BAD_REQUEST';
      return res.status(status).json(body(code, {}, {}, null));
    }
    const race = databaseRace(err);
    if (race) {
      this.log.warn({ ref, code: (err as Prisma.PrismaClientKnownRequestError).code, meta: (err as Prisma.PrismaClientKnownRequestError).meta }, 'simultaneous change');
      return res.status(race === 'CONFLICT' ? 409 : 404).json(body(race, {}, {}, null));
    }
    this.log.error({ ref, err: err instanceof Error ? { message: err.message, stack: err.stack } : err }, 'unhandled');
    return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json(body('INTERNAL', {}, {}, null));
  }
}
