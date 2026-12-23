// 02 §5 plan limits + 04 §14 « Plan versions » (D63): one refusal for every resource a plan counts.
// At the limit ⇒ `403 PLAN_LIMIT`. Above it — the limit went below what the workspace already has (plan edited, plan
// changed) ⇒ `403 PLAN_LIMIT_GRANDFATHERED`: what exists is kept, nothing can be added (AT-BIL-08). Super admin test 22/12
// PLN-005: only the connection of a page told the two apart; a product, an agent, a member, an API key and a webhook
// over a lowered limit answered « Limite du plan atteinte ».
import { AppException } from './app.exception';

/** What a plan limits by count — the `resource` of both codes. Its name on the screens: `plan.resource.<resource>`. */
export const PLAN_RESOURCES = ['products', 'pages', 'agents', 'members', 'api_keys', 'webhooks'] as const;
export type PlanResource = (typeof PLAN_RESOURCES)[number];

/** `limit` −1 = unlimited (never refused here); `current` = what the workspace holds before the addition. */
export const planLimitCode = (limit: number, current: number): 'PLAN_LIMIT' | 'PLAN_LIMIT_GRANDFATHERED' => (limit >= 0 && current > limit ? 'PLAN_LIMIT_GRANDFATHERED' : 'PLAN_LIMIT');

/** The refusal of one more `resource`: `{ resource, limit, current }` under the code of `planLimitCode`. */
export const planLimitError = (resource: PlanResource, limit: number, current: number) => new AppException(planLimitCode(limit, current), { resource, limit, current });

/** Message key of the name of a resource (« produits », « pages »…), null for a value that is not one. */
export const planResourceKey = (resource: unknown): string | null => (typeof resource === 'string' && (PLAN_RESOURCES as readonly string[]).includes(resource) ? `plan.resource.${resource}` : null);

/**
 * The params of an error message with `resource` written in the reader's language (« 3/2 produits », never
 * « 3/2 products » in a French or an Arabic sentence). `label` reads a message key (undefined when absent: the value
 * stays). The `params` of the envelope keep the stored name.
 */
export const withResourceLabel = <T extends Record<string, string | number>>(params: T, label: (key: string) => string | undefined): T => {
  const key = planResourceKey(params.resource);
  const text = key ? label(key) : undefined;
  return text ? { ...params, resource: text } : params;
};
