// Administrator session inside a shop — what it may do (docs/specs/15-back-office-v3.md §4; 04 §17).
// One pure rule for the API guard, the audit row (`allowed`, `rule`) and the screens that explain a refusal.
import { z } from 'zod';

/** `read`: the shop is looked at, nothing is changed (D21-bis). `write`: the administrator acts as the shop's owner; every action is logged under their name. */
export const IMPERSONATION_MODES = ['read', 'write'] as const;
export type ImpersonationMode = (typeof IMPERSONATION_MODES)[number];

/**
 * What Djaber may open to an administrator who acts inside a shop (Configuration › Règles & limites, platform setting
 * `impersonation`). Every switch is OFF until a super admin turns it on:
 * `messageCustomers` write to the shop's customers from the inbox · `secrets` create or change API keys, webhooks, the
 * Google Sheets link and courier accounts (their credentials) · `members` invite or remove members, change roles ·
 * `exportCustomers` start an export and download its file (names and phones in clear).
 */
export const IMPERSONATION_SWITCHES = ['messageCustomers', 'secrets', 'members', 'exportCustomers'] as const;
export type ImpersonationSwitch = (typeof IMPERSONATION_SWITCHES)[number];
export type ImpersonationPolicy = Record<ImpersonationSwitch, boolean>;
export const IMPERSONATION_POLICY_DEFAULTS: ImpersonationPolicy = { messageCustomers: false, secrets: false, members: false, exportCustomers: false };
export const ImpersonationPolicySchema = z.object({ messageCustomers: z.boolean(), secrets: z.boolean(), members: z.boolean(), exportCustomers: z.boolean() }).strict();
/** The stored policy with its defaults (no row, a missing or malformed switch ⇒ forbidden). */
export const impersonationPolicyOf = (value: unknown): ImpersonationPolicy => {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  return Object.fromEntries(IMPERSONATION_SWITCHES.map((k) => [k, v[k] === true])) as ImpersonationPolicy;
};

/**
 * Why a request is refused under an administrator session:
 * `read_only` a write in a read session · `account` the owner's own account (profile, password, 2FA, devices, their
 * notifications and saved views, legal acceptance, a new shop) · `money` the shop's subscription, credits and payment ·
 * `shop` deleting or transferring the shop · `messages` / `secrets` / `members` / `export` a switch Djaber left off.
 */
export const IMPERSONATION_RULES = ['read_only', 'account', 'money', 'shop', 'messages', 'secrets', 'members', 'export'] as const;
export type ImpersonationRule = (typeof IMPERSONATION_RULES)[number];

export type ImpersonationRequest = {
  method: string;
  /** request path, with or without the `/api/v1` prefix and the query string */
  path: string;
  /** merchant permission key of the route (`@RequirePermission`), when it has one */
  permission?: string | null;
  /** a route of the signed-in person (`@Authenticated()`: no shop permission) */
  accountRoute?: boolean;
};

const clean = (path: string) => (path.split('?')[0] ?? '').replace(/^\/api\/v\d+(?=\/)/, '').replace(/\/+$/, '');

/** The rule that refuses the request, or `null` when the session may make it. */
export function impersonationRule(mode: ImpersonationMode, req: ImpersonationRequest, policy: ImpersonationPolicy = IMPERSONATION_POLICY_DEFAULTS): ImpersonationRule | null {
  const path = clean(req.path);
  const method = req.method.toUpperCase();
  const read = method === 'GET' || method === 'HEAD';
  // an export starts a job whose file holds the customers' names and phones in clear (`GET …/export` included)
  const exportPath = /\/(?:export|data-export)$/.test(path);
  if (mode !== 'write') return exportPath ? 'export' : read ? null : 'read_only';

  // « Exporter mes données » is the owner's own account, whatever the switch says
  if (/^\/me\/data-export(?:\/|$)/.test(path)) return read && path !== '/me/data-export' ? null : 'account';
  if (exportPath) return policy.exportCustomers ? null : 'export';
  if (read) return null;

  // files sent with a form of the shop (product picture, logo, attachment) are part of the shop's work
  if (req.accountRoute) return path === '/uploads' ? null : 'account';
  if (/^\/me(?:\/|$)/.test(path)) return 'account';
  const permission = req.permission ?? '';
  if (permission === 'notifications.own') return 'account';
  if (permission.startsWith('billing.')) return 'money';
  if (permission === 'workspace.delete' || permission === 'workspace.transfer') return 'shop';
  if (permission === 'members.write') return policy.members ? null : 'members';
  if (permission === 'integrations.manage' || /^\/delivery\/couriers(?:\/|$)/.test(path)) return policy.secrets ? null : 'secrets';
  if (/^\/conversations\/[^/]+\/messages$/.test(path)) return policy.messageCustomers ? null : 'messages';
  return null;
}

/**
 * Merchant permission keys an administrator who acts in a shop does not hold — the screen mirror of `impersonationRule`:
 * the controls of the subscription, of the shop's deletion or transfer, and of what a switch keeps closed are hidden or
 * greyed as for a member without the key. The API decides; this only keeps the screens honest.
 */
export const impersonationDenied = (policy: ImpersonationPolicy = IMPERSONATION_POLICY_DEFAULTS): ReadonlySet<string> =>
  new Set(['billing.plan', 'billing.write', 'workspace.delete', 'workspace.transfer', ...(policy.members ? [] : ['members.write']), ...(policy.secrets ? [] : ['integrations.manage'])]);
