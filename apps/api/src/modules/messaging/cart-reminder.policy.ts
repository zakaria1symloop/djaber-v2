// PV-DJABER-01 D4 (owner decision 24/12/2026) — how the shops pay for the reminders sent to a silent customer: the platform
// setting `cart_reminders` (back office › Configuration › Règles), read by the reminder job and by the shop's settings.
// No service here: only the database and the shared rules, so any module may read it.
import { prisma, TenantContext } from '@djaber/db';
import { CART_REMINDERS_FEATURE, cartRemindersPolicyOf, type CartRemindersInfo, type CartRemindersPolicy } from '@djaber/shared';

/** The platform policy of the reminders (`PlatformSetting cart_reminders`; no row ⇒ 1 credit per reminder, every plan). */
export const readCartRemindersPolicy = async (): Promise<CartRemindersPolicy> =>
  cartRemindersPolicyOf((await TenantContext.runSystem(() => prisma.platformSetting.findUnique({ where: { key: 'cart_reminders' }, select: { value: true } })))?.value);

/** What a shop is shown and held to: the price of a reminder, and whether its plan may use the reminders. */
export const cartRemindersInfoOf = (policy: CartRemindersPolicy, planFeatures: readonly string[]): CartRemindersInfo => ({ ...policy, included: !policy.planOnly || planFeatures.includes(CART_REMINDERS_FEATURE) });
