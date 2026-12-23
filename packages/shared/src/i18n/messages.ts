// Message catalogue shared by web, API (error messages, notification titles, exports) and mobile (copied at build).
// deck.*  = keys extracted from docs/implementation/06-i18n-copy-deck.md (tools/gen-copy.mjs)
// app.*   = page-specific keys added milestone after milestone (FR copied verbatim from the Figma frames)
// admin-core = keys of the platform admin shell + core screens (M10 web-a; separate file so parallel teams edit different files)
// api-agents = server-rendered texts of the agents module (`agent.api.*`: default names, readiness checklist — M11)
// api-integrations = M11 integrations / public forms server texts (`validation.captcha`, …)
// web-integrations = M11 Settings › Intégrations screens (web-integrations); web-carryovers = M11 web carry-over closures
// web-gaps = fixes of the 2026-10-15 audit (agents, channels, inbox, orders, home, notifications) — fix/gaps-agents-inbox-orders
// web-public = M11 public site (landing, pricing, help centre, legal, account deletion, captcha) — web-public
// backoffice + bo-<area> = the new back office (m12, `/backoffice/*`): shell and kit in `backoffice`, one file per area so the
//   areas are written in parallel (`bo.<area>.*` keys)
// error.* = generated from docs/specs/11-error-catalogue.md (tools/gen-errors.mjs)
import errAr from '../errors/messages.ar.json';
import errEn from '../errors/messages.en.json';
import errFr from '../errors/messages.fr.json';
import appAr from './messages/app.ar.json';
import appEn from './messages/app.en.json';
import appFr from './messages/app.fr.json';
import admAr from './messages/admin-core.ar.json';
import admEn from './messages/admin-core.en.json';
import admFr from './messages/admin-core.fr.json';
import agtAr from './messages/api-agents.ar.json';
import agtEn from './messages/api-agents.en.json';
import agtFr from './messages/api-agents.fr.json';
import intAr from './messages/api-integrations.ar.json';
import intEn from './messages/api-integrations.en.json';
import intFr from './messages/api-integrations.fr.json';
import wintAr from './messages/web-integrations.ar.json';
import wintEn from './messages/web-integrations.en.json';
import wintFr from './messages/web-integrations.fr.json';
import wcoAr from './messages/web-carryovers.ar.json';
import wcoEn from './messages/web-carryovers.en.json';
import wcoFr from './messages/web-carryovers.fr.json';
import wgapAr from './messages/web-gaps.ar.json';
import wgapEn from './messages/web-gaps.en.json';
import wgapFr from './messages/web-gaps.fr.json';
import wpubAr from './messages/web-public.ar.json';
import wpubEn from './messages/web-public.en.json';
import wpubFr from './messages/web-public.fr.json';
import boCoreAr from './messages/backoffice.ar.json';
import boCoreEn from './messages/backoffice.en.json';
import boCoreFr from './messages/backoffice.fr.json';
import boShopsAr from './messages/bo-shops.ar.json';
import boShopsEn from './messages/bo-shops.en.json';
import boShopsFr from './messages/bo-shops.fr.json';
import boModerationAr from './messages/bo-moderation.ar.json';
import boModerationEn from './messages/bo-moderation.en.json';
import boModerationFr from './messages/bo-moderation.fr.json';
import boSupportAr from './messages/bo-support.ar.json';
import boSupportEn from './messages/bo-support.en.json';
import boSupportFr from './messages/bo-support.fr.json';
import boPaymentsAr from './messages/bo-payments.ar.json';
import boPaymentsEn from './messages/bo-payments.en.json';
import boPaymentsFr from './messages/bo-payments.fr.json';
import boAiAr from './messages/bo-ai.ar.json';
import boAiEn from './messages/bo-ai.en.json';
import boAiFr from './messages/bo-ai.fr.json';
import boSocialAr from './messages/bo-social.ar.json';
import boSocialEn from './messages/bo-social.en.json';
import boSocialFr from './messages/bo-social.fr.json';
import boReportsAr from './messages/bo-reports.ar.json';
import boReportsEn from './messages/bo-reports.en.json';
import boReportsFr from './messages/bo-reports.fr.json';
import boJournalAr from './messages/bo-journal.ar.json';
import boJournalEn from './messages/bo-journal.en.json';
import boJournalFr from './messages/bo-journal.fr.json';
import boSettingsAr from './messages/bo-settings.ar.json';
import boSettingsEn from './messages/bo-settings.en.json';
import boSettingsFr from './messages/bo-settings.fr.json';
import deckAr from './messages/deck.ar.json';
import deckEn from './messages/deck.en.json';
import deckFr from './messages/deck.fr.json';
import type { AppLocale } from './index';

type Flat = Record<string, string>;
const withErrors = (base: Flat, app: Flat, errors: Flat, admin: Flat = {}): Flat => {
  const out: Flat = { ...base, ...app, ...admin };
  for (const [code, text] of Object.entries(errors)) out[`error.${code}`] = text;
  return out;
};

export const MESSAGES: Record<AppLocale, Flat> = {
  fr: withErrors(deckFr, appFr, errFr, { ...admFr, ...agtFr, ...intFr, ...wintFr, ...wcoFr, ...wpubFr, ...wgapFr, ...boCoreFr, ...boShopsFr, ...boModerationFr, ...boSupportFr, ...boPaymentsFr, ...boAiFr, ...boSocialFr, ...boReportsFr, ...boJournalFr, ...boSettingsFr }),
  ar: withErrors(deckAr, appAr, errAr, { ...admAr, ...agtAr, ...intAr, ...wintAr, ...wcoAr, ...wpubAr, ...wgapAr, ...boCoreAr, ...boShopsAr, ...boModerationAr, ...boSupportAr, ...boPaymentsAr, ...boAiAr, ...boSocialAr, ...boReportsAr, ...boJournalAr, ...boSettingsAr }),
  en: withErrors(deckEn, appEn, errEn, { ...admEn, ...agtEn, ...intEn, ...wintEn, ...wcoEn, ...wpubEn, ...wgapEn, ...boCoreEn, ...boShopsEn, ...boModerationEn, ...boSupportEn, ...boPaymentsEn, ...boAiEn, ...boSocialEn, ...boReportsEn, ...boJournalEn, ...boSettingsEn }),
};

/** Flat `key -> ICU message` map of a locale. */
export const getMessages = (locale: AppLocale): Flat => MESSAGES[locale] ?? MESSAGES.fr;

/**
 * PV 08/11 « l'unité de produit n'est pas traduite »: the system units (seeded once for every shop: Pièce, Kilogramme…)
 * are stored in French; their name and abbreviation in a language (keys `unit.system.<abbreviation>.name|abbr`).
 * null for a unit the shop created (its own words).
 */
export const systemUnitText = (abbreviation: string, locale: AppLocale): { name: string; abbreviation: string } | null => {
  const m = getMessages(locale);
  const name = m[`unit.system.${abbreviation}.name`];
  return name ? { name, abbreviation: m[`unit.system.${abbreviation}.abbr`] ?? abbreviation } : null;
};
