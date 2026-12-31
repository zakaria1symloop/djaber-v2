// PV-DJABER-04 point 7 (meeting 24/12/2026, choices of Houssem 31/12) — the platform rule of the reminders sent to a silent
// customer: the setting `cart_reminders` (back office › Configuration › Règles › « Relances des clients »), on / off for every
// shop and who writes them (the platform text or the shop's own, or the shop's AI). Read by the reminder job and by the shop's
// settings. No service here: only the database and the shared rules, so any module may read it.
import { prisma, TenantContext } from '@djaber/db';
import { cartRemindersPolicyOf, type CartRemindersPolicy } from '@djaber/shared';

/** The platform rule of the reminders (`PlatformSetting cart_reminders`; no row ⇒ on, written by the platform). */
export const readCartRemindersPolicy = async (): Promise<CartRemindersPolicy> =>
  cartRemindersPolicyOf((await TenantContext.runSystem(() => prisma.platformSetting.findUnique({ where: { key: 'cart_reminders' }, select: { value: true } })))?.value);
