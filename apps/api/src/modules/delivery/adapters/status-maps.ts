// 05-integrations §2.2–§2.4 — raw courier status → `ShipmentStatus` (+ `FailureReason`), one table per provider
// (`zrexpress.statuses`, `ecotrack.statuses` + NOEST's keys, `yalidine.statuses`). Raw strings are compared case- and
// accent-insensitively: an exact match wins, else the LONGEST table entry contained in the raw text (so that
// "Pas encore expédié" is `sent`, not "Expédié" = `in_transit`; "Retour livré" is `returned`, not "Livré").
// Unknown raw ⇒ `null`: the event is stored and the status is left unchanged (DLV-04, AT-DLV-04).
import type { FailureReasonCode, ShipmentStatusName } from '@djaber/shared';
import type { CourierProvider } from './courier-adapter';

export type StatusRow = readonly [raw: string, mapped: ShipmentStatusName, reason?: FailureReasonCode];

export const ZREXPRESS_STATUSES: readonly StatusRow[] = [
  ['En préparation', 'sent'],
  ['Préparation', 'sent'],
  ['Ramassé', 'picked_up'],
  ['Ramassée', 'picked_up'],
  ['Collecté', 'picked_up'],
  ['Expédié', 'in_transit'],
  ['En transit', 'in_transit'],
  ['Vers wilaya', 'in_transit'],
  ['Centre', 'in_transit'],
  ['Hub', 'in_transit'],
  ['Sorti en livraison', 'out_for_delivery'],
  ['En livraison', 'out_for_delivery'],
  ['En cours de livraison', 'out_for_delivery'],
  ['Livré', 'delivered'],
  ['Livrée', 'delivered'],
  ['Encaissé', 'delivered'],
  ['Tentative échouée', 'failed', 'unreachable'],
  ['Client injoignable', 'failed', 'unreachable'],
  ['Ne répond pas', 'failed', 'unreachable'],
  ['Adresse erronée', 'failed', 'address'],
  ['Adresse incorrecte', 'failed', 'address'],
  ['Refusé', 'failed', 'refused'],
  ['Client refuse', 'failed', 'refused'],
  ['Endommagé', 'failed', 'damaged'],
  ['Retour vers vendeur', 'returned'],
  ['Retourné', 'returned'],
  ['Retour livré', 'returned'],
  ['Annulé', 'cancelled'],
  // new platform (api.zrexpress.app, 05-integrations §2.2b): parcel states + situations, French labels and English slugs
  ['Commande reçue', 'sent'],
  ['OrderReceived', 'sent'],
  ['ReadyToDispatch', 'sent'],
  ['Confirmé au bureau', 'in_transit'],
  ['Nouveau', 'sent'],
  ['Créé', 'sent'],
  ['Confirmé', 'sent'],
  ['Confirmée', 'sent'],
  ['Prêt à expédier', 'sent'],
  ['En attente de ramassage', 'sent'],
  ['Pas encore ramassé', 'sent'],
  ['Dispatch', 'in_transit'],
  ['Dispatché', 'in_transit'],
  ['Au hub', 'in_transit'],
  ['Reçu au hub', 'in_transit'],
  ['Transfert', 'in_transit'],
  ['En distribution', 'out_for_delivery'],
  ['Payé', 'delivered'],
  ['Échec de livraison', 'failed', 'other'],
  ['Non livré', 'failed', 'other'],
  ['Injoignable', 'failed', 'unreachable'],
  ['Client absent', 'failed', 'unreachable'],
  ['Téléphone éteint', 'failed', 'unreachable'],
  ['Retour en cours', 'returned'],
  ['En retour', 'returned'],
  ['Retour reçu', 'returned'],
  ['Retourné au vendeur', 'returned'],
  ['Supprimé', 'cancelled'],
  ['Annulée', 'cancelled'],
  // ZR workflow states (docs.zrexpress.app « Workflow States and Situations », 29/11): slugs read as words
  // (`appel_confirmation`, `recouvert`) and the enum names of the parcel answer split into words (`ReadyToDispatch`)
  ['En traitement', 'sent'],
  ['Appel de confirmation', 'sent'],
  ['Appel confirmation', 'sent'],
  ['Commande confirmée', 'sent'],
  ['Sortie en livraison', 'out_for_delivery'],
  ['Recouvert', 'delivered'],
  ['Commune erronée', 'failed', 'address'],
  ['Réinjecté dans le stock', 'returned'],
  ['Order received', 'sent'],
  ['Ready to dispatch', 'sent'],
  ['Collected', 'picked_up'],
  ['Dispatched', 'in_transit'],
  ['created', 'sent'],
  ['confirmed', 'sent'],
  ['ready to ship', 'sent'],
  ['picked up', 'picked_up'],
  ['in transit', 'in_transit'],
  ['out for delivery', 'out_for_delivery'],
  ['delivered', 'delivered'],
  ['delivery failed', 'failed', 'other'],
  ['unreachable', 'failed', 'unreachable'],
  ['refused', 'failed', 'refused'],
  ['returned', 'returned'],
  ['cancelled', 'cancelled'],
  ['canceled', 'cancelled'],
];

export const ECOTRACK_STATUSES: readonly StatusRow[] = [
  ['Créé', 'sent'],
  ['En préparation', 'sent'],
  ['Prêt à expédier', 'sent'],
  ['Ramassé', 'picked_up'],
  ['Collecté', 'picked_up'],
  ['Reçu au hub', 'in_transit'],
  ['Expédié', 'in_transit'],
  ['En transit', 'in_transit'],
  ['Transféré', 'in_transit'],
  ['Sorti en livraison', 'out_for_delivery'],
  ['En livraison', 'out_for_delivery'],
  ['Livré', 'delivered'],
  ['Tentative échouée', 'failed', 'unreachable'],
  ['Client absent', 'failed', 'unreachable'],
  ['Injoignable', 'failed', 'unreachable'],
  ['Adresse introuvable', 'failed', 'address'],
  ['Refusé', 'failed', 'refused'],
  ['Endommagé', 'failed', 'damaged'],
  ['Retour', 'returned'],
  ['Retourné au vendeur', 'returned'],
  ['Retour livré', 'returned'],
  ['Annulé', 'cancelled'],
  ['Supprimé', 'cancelled'],
  // EcoTrack API keys (activity `status` of get/tracking/info, order status enum; reference client dz-delivery, 26/10):
  // the French labels drift per courier, the keys do not
  ['order_information_received_by_carrier', 'sent'],
  ['prete_a_expedier', 'sent'],
  ['prete_a_preparer', 'sent'],
  ['en_preparation_stock', 'sent'],
  ['en_ramassage', 'sent'],
  ['picked', 'picked_up'],
  ['accepted_by_carrier', 'picked_up'],
  ['vers_hub', 'in_transit'],
  ['en_hub', 'in_transit'],
  ['vers_wilaya', 'in_transit'],
  ['suspendu', 'in_transit'],
  ['dispatched_to_driver', 'out_for_delivery'],
  ['attempt_delivery', 'failed', 'unreachable'],
  ['livred', 'delivered'],
  ['encaissed', 'delivered'],
  ['payed', 'delivered'],
  ['livre_non_encaisse', 'delivered'],
  ['encaisse_non_paye', 'delivered'],
  ['paiements_prets', 'delivered'],
  ['paye_et_archive', 'delivered'],
  ['return_asked', 'returned'],
  ['return_in_transit', 'returned'],
  ['return_received', 'returned'],
  ['retour_chez_livreur', 'returned'],
  ['retour_transit_entrepot', 'returned'],
  ['retour_en_traitement', 'returned'],
  ['retour_recu', 'returned'],
  ['retour_archive', 'returned'],
  ['annule', 'cancelled'],
];

export const YALIDINE_STATUSES: readonly StatusRow[] = [
  ['Pas encore expédié', 'sent'],
  ['A vérifier', 'sent'],
  ['En préparation', 'sent'],
  ['Pas encore ramassé', 'sent'],
  ['Prêt à expédier', 'sent'],
  // official list of `last_status` (Yalidine / Guepex API docs « Parcels », 29/11); « En alerte », « Alerte résolue »,
  // « Colis abandonné », « Switch annulé », « Echange échoué » stay unmapped (stored, the status is left as it is)
  ['En passation', 'sent'],
  ['Ramassé', 'picked_up'],
  ['Transfert', 'in_transit'],
  ['Expédié', 'in_transit'],
  ['Centre', 'in_transit'],
  ['En localisation', 'in_transit'],
  ['Vers Wilaya', 'in_transit'],
  ['En transit', 'in_transit'],
  ['Reçu à Wilaya', 'in_transit'],
  ['Prêt pour livreur', 'in_transit'],
  ['Bloqué', 'in_transit'],
  ['Débloqué', 'in_transit'],
  ['En attente du client', 'out_for_delivery'],
  ['Sorti en livraison', 'out_for_delivery'],
  ['En attente', 'out_for_delivery'],
  ['Livré', 'delivered'],
  ['Tentative échouée', 'failed', 'unreachable'],
  ['Echèc livraison', 'failed', 'other'],
  ['Retour vers centre', 'returned'],
  ['Retourné au centre', 'returned'],
  ['Retour transfert', 'returned'],
  ['Retour groupé', 'returned'],
  ['Retour à retirer', 'returned'],
  ['Retour en traitement', 'returned'],
  ['Retour non retiré', 'returned'],
  ['Retour vers vendeur', 'returned'],
  ['Retourné au vendeur', 'returned'],
  ['Retour livré', 'returned'],
  ['Annulé', 'cancelled'],
  ['Supprimé', 'cancelled'],
];

/**
 * NOEST Express = EcoTrack's NOEST platform (22/12, 05-integrations §2.3b; read with the `ecotrack` table): `activity[].event_key` of get/trackings/info (dz-delivery, built from « NOEST
 * Public API v2.3 », + relaidz keys) and the English labels of `event` when no key is sent. Remark events
 * (edited_informations, edit_price, edit_wilaya, extra_fee) are skipped by the adapter. `mise_a_jour` / « Delivery
 * attempt » stay unmapped until checked against the PDF (an update may or may not be a failed attempt: stored, status
 * unchanged). Finance events after a delivery (`verssement_…`) read as delivered.
 */
export const NOEST_STATUSES: readonly StatusRow[] = [
  ['upload', 'sent'],
  ['Uploaded to system', 'sent'],
  ['customer_validation', 'sent'],
  ['validation_collect_colis', 'picked_up'],
  ['picked_up', 'picked_up'],
  ['Package Picked Up', 'picked_up'],
  ['validation_reception_admin', 'in_transit'],
  ['validation_reception', 'in_transit'],
  ['Reception validated', 'in_transit'],
  ['pickedup', 'in_transit'],
  ['Picked up by driver', 'in_transit'],
  ['en_transit', 'in_transit'],
  ['vers_hub', 'in_transit'],
  ['en_hub', 'in_transit'],
  ['sent_to_redispatch', 'in_transit'],
  ['Sent for redispatch', 'in_transit'],
  ['nouvel_tentative_asked_by_customer', 'in_transit'],
  ['New attempt requested by seller', 'in_transit'],
  ['return_redispatched_to_livraison', 'in_transit'],
  ['Return put back for delivery', 'in_transit'],
  ['valid_return_pickup', 'in_transit'],
  ['colis_suspendu', 'in_transit'],
  ['Suspended', 'in_transit'],
  ['fdr_activated', 'out_for_delivery'],
  ['en_livraison', 'out_for_delivery'],
  ['Out for delivery', 'out_for_delivery'],
  ['tentative_echouee', 'failed', 'unreachable'],
  ['livre', 'delivered'],
  ['livred', 'delivered'],
  ['Delivered', 'delivered'],
  ['verssement_admin_cust', 'delivered'],
  ['verssement_admin_cust_canceled', 'delivered'],
  ['verssement_hub_cust_canceled', 'delivered'],
  ['validation_reception_cash_by_partener', 'delivered'],
  ['Amount transmitted to partner', 'delivered'],
  ['Amount received by partner', 'delivered'],
  ['echange_valide', 'delivered'],
  ['echange_valid_by_hub', 'delivered'],
  ['Exchange validated', 'delivered'],
  ['Exchange validated by hub', 'delivered'],
  ['pickup_picked_recu', 'delivered'],
  ['colis_pickup_transmit_to_partner', 'delivered'],
  ['return_asked_by_customer', 'returned'],
  ['return_asked_by_hub', 'returned'],
  ['Return requested by partner', 'returned'],
  ['retour_en_cours', 'returned'],
  ['Return in transit', 'returned'],
  ['retour_dispatched_to_partenaires', 'returned'],
  ['return_dispatched_to_partenaire', 'returned'],
  ['Return dispatched to partner', 'returned'],
  ['colis_retour_transmit_to_partner', 'returned'],
  ['Return package transmitted to partner', 'returned'],
  ['annulation_dispatch_retour', 'returned'],
  ['cancel_return_dispatched_to_partenaire', 'returned'],
  ['livraison_echoue_recu', 'returned'],
  ['Return received by partner', 'returned'],
  ['return_validated_by_partener', 'returned'],
  ['Return validated by partner', 'returned'],
  ['return_dispatched_to_warehouse', 'returned'],
  ['Return dispatched to warehouse', 'returned'],
  ['retourne', 'returned'],
  ['ask_to_delete_by_admin', 'cancelled'],
  ['ask_to_delete_by_hub', 'cancelled'],
  ['Deletion requested', 'cancelled'],
  ['annule', 'cancelled'],
];

/**
 * Yalidine / Guepex `histories[].reason` of a failed attempt (API docs « Histories », 29/11) → failure reason. The parcel
 * itself only says « Tentative échouée » / « Echèc livraison »; the reason is read from its history.
 */
export const YALIDINE_REASONS: readonly (readonly [reason: string, code: FailureReasonCode])[] = [
  ['Téléphone injoignable', 'unreachable'],
  ['Client ne répond pas', 'unreachable'],
  ['Faux numéro', 'unreachable'],
  ['Client absent', 'unreachable'],
  ['Client no-show', 'unreachable'],
  ['Annulé par le client', 'refused'],
  ['Commande double', 'refused'],
  ["Le client n'a pas commandé", 'refused'],
  ['Client incapable de payer', 'refused'],
  ['Wilaya erronée', 'address'],
  ['Commune erronée', 'address'],
  ['Adresse non livrable', 'address'],
  ['Produit cassé ou défectueux', 'damaged'],
  ['Produit erroné', 'other'],
  ['Produit manquant', 'other'],
];
/** The failure reason of a Yalidine history reason (« Client absent (reporté) » ⇒ unreachable); unknown ⇒ null. */
export const yalidineReason = (reason: string | null | undefined): FailureReasonCode | null => {
  const n = normalizeRaw(reason ?? '');
  if (!n) return null;
  return YALIDINE_REASONS.find(([r]) => ` ${n} `.includes(` ${normalizeRaw(r)} `))?.[1] ?? null;
};

export const STATUS_TABLES: Record<Exclude<CourierProvider, 'manual'>, readonly StatusRow[]> = {
  zrexpress: ZREXPRESS_STATUSES,
  // EcoTrack accounts on NOEST's platform (app.noest-dz.com) speak NOEST's event keys
  ecotrack: [...ECOTRACK_STATUSES, ...NOEST_STATUSES],
  yalidine: YALIDINE_STATUSES,
};

/** Case-, accent- and spacing-insensitive form of a raw status. */
export const normalizeRaw = (raw: string) =>
  raw
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const compiled = new Map<string, { key: string; mapped: ShipmentStatusName; reason: FailureReasonCode | null }[]>();
const rowsOf = (provider: Exclude<CourierProvider, 'manual'>) => {
  let rows = compiled.get(provider);
  if (!rows) {
    rows = STATUS_TABLES[provider].map(([raw, mapped, reason]) => ({ key: normalizeRaw(raw), mapped, reason: reason ?? null }));
    compiled.set(provider, rows);
  }
  return rows;
};

export type MappedStatus = { mapped: ShipmentStatusName; failureReason: FailureReasonCode | null };

/** `null` = unknown raw status (event stored, status unchanged). */
export const mapCourierStatus = (provider: CourierProvider, raw: string | null | undefined): MappedStatus | null => {
  if (provider === 'manual' || !raw) return null;
  const n = normalizeRaw(raw);
  if (!n) return null;
  const rows = rowsOf(provider);
  const exact = rows.find((r) => r.key === n);
  if (exact) return { mapped: exact.mapped, failureReason: exact.reason };
  let best: (typeof rows)[number] | null = null;
  for (const r of rows) {
    if (!(` ${n} `.includes(` ${r.key} `))) continue;
    if (!best || r.key.length > best.key.length) best = r;
  }
  return best ? { mapped: best.mapped, failureReason: best.reason } : null;
};
