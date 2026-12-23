// PII masking (07-non-functional: customer name / phone masked in admin viewers and logs). Shared by the admin viewers
// (ADM-17) and the merchant inbox read through a read-only impersonation session (recette 11/11, Badro).
import { TenantContext } from '@djaber/db';
import { impersonationRule } from '@djaber/shared';

/** PII masking of admin viewers and lists (07-non-functional: masked in admin viewers and logs). `0661987654` ⇒ `06•• •• •• 54`. */
export const maskPhone = (p: string | null | undefined): string | null => {
  if (!p) return null;
  const d = p.replace(/\s+/g, '');
  if (d.length < 5) return '••••';
  return `${d.slice(0, 2)}•• •• •• ${d.slice(-2)}`;
};
/** "Mehdi Hadj" ⇒ "Mehdi H." */
export const maskName = (n: string | null | undefined): string => {
  const parts = (n ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '—';
  return parts.length === 1 ? parts[0]! : `${parts[0]} ${parts[parts.length - 1]![0]}.`;
};
/** Phone-like digit runs inside a text (≥ 8 digits) are masked too. */
export const maskText = (t: string | null | undefined): string | null => (t ? t.replace(/(\+?\d[\d .-]{7,}\d)/g, (m) => maskPhone(m.replace(/[ .-]/g, '')) ?? m) : t ?? null);

/** Links of a text (a parcel's public tracking page…) are not opened from a list read without a reason (UX-118). */
export const maskLinks = (t: string | null | undefined): string | null => (t ? t.replace(/\b(?:https?:\/\/|www\.)\S+/gi, '••••') : t ?? null);

/**
 * What a read-only « Se connecter en tant que » session may call (04 §17): reads only, and no export — `GET …/export` and
 * `GET /me/data-export` start a job whose file holds the customers' names and phones in clear, which the admin never reads
 * (workflow test 22/12, ADW-022: 5 exports of 5 downloaded). One rule for the guard and for the audit row (`allowed`).
 */
export const impersonationAllows = (method: string, path: string): boolean => impersonationRule('read', { method, path }) === null;

/** The request is a platform admin inside a workspace through « Se connecter en tant que » (a read session or a write session). */
export const impersonating = (): boolean => !!TenantContext.maybe()?.impersonation;

/**
 * Customers' names, phones and addresses are masked for the admin who LOOKS at a shop (read session). An admin who ACTS in
 * the shop (write session, specs 15 §4) reads them as the owner does: an order or a customer they edit must be saved with
 * its real values, never with a masked copy. The session, its reason and every request are in the audit log.
 */
export const adminMasked = (): boolean => {
  const i = TenantContext.maybe()?.impersonation;
  return !!i && i.mode !== 'write';
};

/** An export under an admin session: never in a read session; in a write session only when Djaber opened « Exporter les clients ». */
export const exportForbidden = (): boolean => {
  const i = TenantContext.maybe()?.impersonation;
  return !!i && !(i.mode === 'write' && i.policy?.exportCustomers === true);
};

/** A job's file link: never for an export under a read-only admin session — a file the shop exported earlier holds names and phones in clear (04 §17). */
export const jobFileReadable = (kind: string): boolean => !(kind === 'export' && exportForbidden());

/**
 * J13r-1 — the user whose per-user rows a screen shows: the signed-in user, or during a read-only impersonation the shop
 * owner (the admin sees the shop as the merchant does: notifications, notification preferences, saved views, sessions,
 * « mine » filters). Writes stay refused by the tenant guard; audit rows keep the admin as actor.
 */
export const viewerUserId = (): string | undefined => {
  const t = TenantContext.maybe();
  return t?.impersonation?.ownerUserId ?? t?.userId;
};

/** IPv4 `154.246.12.34` ⇒ `154.246.x.x` (admin screens and impersonation). */
export const maskIp = (ip: string | null | undefined): string | null => (ip ? ip.replace(/\.\d+\.\d+$/, '.x.x') : null);
