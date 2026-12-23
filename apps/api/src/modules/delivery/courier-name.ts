// PV-DJABER-03 D7 (owner decision 22/12/2026) — the name of a delivery company as the CUSTOMER reads it.
// « Chaque solution de livraison affiche le nom que le client connaît » (a Guepex account shown as « Yalidine »): the
// shop's « Nom affiché » of the courier account, else the provider's public name (« ZR Express », « EcoTrack »,
// « Yalidine »; the shop's own delivery in the reader's language). The ONE rule of every text a customer reads:
// the AI's answers (`lookup_order`, the delivery-company question of the recap), the « en route » message, the inbox
// templates / system messages that carry `{courier}`, the public tracking page. Merchant screens keep their own rules.
// It replaces the rule of 23/11 (CMD-1019: « the delivery company's name, never the shop's label of its account »).
import type { AppLocale } from '@djaber/shared';
import { providerName } from './adapters/courier-adapter';

export type NamedCourier = { provider: string; courierAccount?: { displayName?: string | null } | null };

/** Display name of the courier account, else the provider's public name. Never empty, never a provider code. */
export const customerCourierName = (s: NamedCourier, locale: AppLocale = 'fr'): string => s.courierAccount?.displayName?.trim() || providerName(s.provider, locale);

/** The same for a courier account row (it carries its own display name). */
export const customerCourierAccountName = (a: { provider: string; displayName?: string | null }, locale: AppLocale = 'fr'): string => customerCourierName({ provider: a.provider, courierAccount: a }, locale);
