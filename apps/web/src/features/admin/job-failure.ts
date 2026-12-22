// What the toast of a failed admin job says (QA 21/12, point 32a). A job that says why (`error.details.reason`, e.g. the AI
// translation whose answer did not validate) gets its own sentence, `admin.job.failed.<reason>`; the others keep the
// message of their error code, now with its placeholders (`error.params`).
import type { AdminJobDto } from '@djaber/shared';
import type { TFunction } from '@/lib/format-message';

export const jobFailureMessage = (t: TFunction, error: AdminJobDto['error']): { message: string; detailed: boolean } => {
  const reason = error?.details?.reason;
  const key = typeof reason === 'string' ? `admin.job.failed.${reason}` : null;
  if (key && t.has(key)) return { message: t(key, { locale: '', why: '', ...error!.details }), detailed: true };
  const code = error?.code && t.has(`error.${error.code}`) ? error.code : 'INTERNAL';
  return { message: t(`error.${code}`, error?.params), detailed: false };
};
