// ADM-04 impact line of the plan editor — how each limit named by the dry run (`PATCH /admin/plans/:id { dryRun: true }`
// → `impact.overLimit[].limit`, written by `impact()` of billing-admin.service: `IMPACT_LIMITS`) is called on the screen.
// Super admin test 22/12 PLN-005: the screen built the key from the name (`admin.plans.edit.products`), a key that does
// not exist, and showed it as such. The name of the limit is the label of its field in this same form.

/** Limit of the impact → the field of the form that sets it (labels `admin.plans.edit.<field>`). */
export const IMPACT_LIMIT_FIELD = { pages: 'maxPages', agents: 'maxAgents', products: 'maxProducts', members: 'maxMembers' } as const;
export type ImpactLimit = keyof typeof IMPACT_LIMIT_FIELD;

const known = (limit: string): limit is ImpactLimit => Object.prototype.hasOwnProperty.call(IMPACT_LIMIT_FIELD, limit);

/**
 * The i18n key of the label of a limit of the impact. A name this screen does not know (a limit the server would count
 * one day) reads « Une limite du plan » — a sentence, never a key and never the name of a field.
 */
export const impactLimitLabelKey = (limit: string): string => `admin.plans.edit.${known(limit) ? IMPACT_LIMIT_FIELD[limit] : 'limitOther'}`;
